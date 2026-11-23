/**
 * QA Suite: Scientific References, Knowledge Graph & Link Suggestions Verification
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
const PMID_REGEX = /^\d{1,10}$/;

function validateReference(ref) {
  const warnings = [];
  if (!ref.title || !ref.title.trim()) {
    throw new Error('Title required');
  }

  let validDoi;
  if (ref.doi) {
    const cleanDoi = ref.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
    if (DOI_REGEX.test(cleanDoi)) {
      validDoi = cleanDoi;
    } else {
      warnings.push('Invalid DOI');
    }
  }

  let validPmid;
  if (ref.pmid) {
    const cleanPmid = String(ref.pmid).trim();
    if (PMID_REGEX.test(cleanPmid)) {
      validPmid = cleanPmid;
    } else {
      warnings.push('Invalid PMID');
    }
  }

  let url = ref.url;
  if (!url && validDoi) {
    url = `https://doi.org/${validDoi}`;
  }

  return {
    isValid: warnings.length === 0,
    warnings,
    validated: {
      id: ref.id || 'ref-1',
      title: ref.title.trim(),
      authors: ref.authors || [],
      journal: ref.journal,
      year: ref.year,
      doi: validDoi,
      pmid: validPmid,
      url,
      evidenceType: ref.evidenceType || 'OTHER',
    },
  };
}

function buildKnowledgeGraph(articles) {
  const nodes = [];
  const edges = [];
  const specialties = new Set();
  const topics = new Set();

  for (const art of articles) {
    specialties.add(art.specialty);
    (art.topics || []).forEach((t) => topics.add(t));

    nodes.push({ id: `article:${art.id}`, type: 'article', label: art.title });
    edges.push({ source: `article:${art.id}`, target: `specialty:${art.specialty}`, type: 'belongs_to_specialty' });

    for (const top of art.topics || []) {
      edges.push({ source: `article:${art.id}`, target: `topic:${top}`, type: 'tags_topic' });
    }
  }

  for (const spec of specialties) {
    nodes.push({ id: `specialty:${spec}`, type: 'specialty', label: spec });
  }
  for (const top of topics) {
    nodes.push({ id: `topic:${top}`, type: 'topic', label: top });
  }

  return { nodes, edges, specialtiesCount: specialties.size, topicsCount: topics.size };
}

function generateLinkSuggestions(sourceArticle, publishedArticles) {
  const suggestions = [];
  const sourceTopics = new Set(sourceArticle.topics || []);

  for (const target of publishedArticles) {
    if (target.id === sourceArticle.id) continue;
    let score = 0;
    if (sourceArticle.specialty === target.specialty) score += 40;
    for (const t of target.topics || []) {
      if (sourceTopics.has(t)) score += 30;
    }

    if (score >= 25) {
      suggestions.push({
        sourceArticleId: sourceArticle.id,
        targetArticleId: target.id,
        targetTitle: target.title,
        relevanceScore: Math.min(score, 100),
      });
    }
  }

  return suggestions.sort((a, b) => b.relevanceScore - a.relevanceScore);
}

test('1. Reference Validator: correctly parses and validates DOIs, PMIDs, and Evidence Types', () => {
  const rawRef = {
    title: '2023 ESH Guidelines for the management of arterial hypertension',
    journal: 'Journal of Hypertension',
    year: 2023,
    doi: '10.1097/HJH.0000000000003480',
    pmid: '37345492',
    evidenceType: 'CLINICAL_GUIDELINE',
  };

  const res = validateReference(rawRef);
  assert.strictEqual(res.isValid, true);
  assert.strictEqual(res.validated.doi, '10.1097/HJH.0000000000003480');
  assert.strictEqual(res.validated.url, 'https://doi.org/10.1097/HJH.0000000000003480');
  assert.strictEqual(res.validated.evidenceType, 'CLINICAL_GUIDELINE');
});

test('2. Knowledge Graph: generates connected nodes and edges for articles, specialties, and topics', () => {
  const articles = [
    { id: 'art-1', title: 'کنترل پرفشاری خون', specialty: 'قلب و عروق', topics: ['فشار خون', 'تغذیه'] },
    { id: 'art-2', title: 'داروهای کاهنده فشار خون', specialty: 'قلب و عروق', topics: ['فشار خون', 'دارودرمانی'] },
    { id: 'art-3', title: 'تغذیه در دیابت', specialty: 'غدد و متابولیسم', topics: ['دیابت', 'تغذیه'] },
  ];

  const graph = buildKnowledgeGraph(articles);
  assert.strictEqual(graph.nodes.length, 3 + 2 + 4); // 3 articles + 2 specialties + 4 topics
  assert.strictEqual(graph.specialtiesCount, 2);
  assert.strictEqual(graph.topicsCount, 4);
});

test('3. Link Suggestions Engine: suggests internal links based on specialty match and shared topics', () => {
  const articles = [
    { id: 'art-1', title: 'کنترل پرفشاری خون', specialty: 'قلب و عروق', topics: ['فشار خون', 'تغذیه'] },
    { id: 'art-2', title: 'داروهای کاهنده فشار خون', specialty: 'قلب و عروق', topics: ['فشار خون', 'دارودرمانی'] },
    { id: 'art-3', title: 'تغذیه در دیابت', specialty: 'غدد و متابولیسم', topics: ['دیابت', 'تغذیه'] },
  ];

  const suggestions = generateLinkSuggestions(articles[0], articles);
  assert.strictEqual(suggestions.length, 2);
  assert.strictEqual(suggestions[0].targetArticleId, 'art-2');
  assert.strictEqual(suggestions[0].relevanceScore, 70); // 40 (spec) + 30 (topic: فشار خون)
  assert.strictEqual(suggestions[1].targetArticleId, 'art-3');
  assert.strictEqual(suggestions[1].relevanceScore, 30); // 30 (topic: تغذیه)
});
