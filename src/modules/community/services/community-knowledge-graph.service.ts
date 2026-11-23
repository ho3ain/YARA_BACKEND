import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { tokenize, countOccurrences, keywordKey } from '../utils/persian-normalizer';

export type KnowledgeGraphNodeType = 'article' | 'specialty' | 'topic' | 'concept';
export type KnowledgeGraphEdgeType =
  | 'belongs_to_specialty'
  | 'tags_topic'
  | 'internal_link'
  | 'suggested_link';

export interface KnowledgeGraphNode {
  id: string; // `${type}:${id}`
  type: KnowledgeGraphNodeType;
  refId: string;
  label: string;
  slug?: string;
  specialty?: string;
  viewsCount?: number;
  likesCount?: number;
  inboundLinksCount: number;
  outboundLinksCount: number;
  isOrphan: boolean;
}

export interface KnowledgeGraphEdge {
  id: string;
  source: string; // node id
  target: string; // node id
  type: KnowledgeGraphEdgeType;
  label?: string;
  score?: number;
}

export interface LinkSuggestion {
  id: string;
  sourceArticleId: string;
  targetArticleId: string;
  targetTitle: string;
  targetSlug: string;
  targetSpecialty: string;
  suggestedAnchor: string;
  relevanceScore: number;
  reason: { fa: string; en: string };
}

export interface KnowledgeGraphResponse {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  stats: {
    totalArticles: number;
    totalSpecialties: number;
    totalTopics: number;
    totalInternalLinks: number;
    totalSuggestions: number;
    orphanArticlesCount: number;
  };
}

@Injectable()
export class CommunityKnowledgeGraphService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Generates the medical Knowledge Graph representation from published articles,
   * clinical specialties, health topics, and link relationships.
   */
  async getKnowledgeGraph(): Promise<KnowledgeGraphResponse> {
    const rawArticles = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT post_id, title, summary, body, specialty, topics, views_count, likes_count, published_at
       FROM community.community_posts
       WHERE status = 'PUBLISHED' AND post_type = 'ARTICLE'
       ORDER BY published_at DESC
       LIMIT 100`,
    );

    const nodes: KnowledgeGraphNode[] = [];
    const edges: KnowledgeGraphEdge[] = [];
    const specialtySet = new Set<string>();
    const topicSet = new Set<string>();

    for (const art of rawArticles) {
      const artId = art.post_id as string;
      const title = (art.title as string) || 'بدون عنوان';
      const specialty = (art.specialty as string) || 'عمومی';
      const topics = (art.topics as string[]) || [];

      specialtySet.add(specialty);
      topics.forEach((t) => topicSet.add(t));

      // Article node
      nodes.push({
        id: `article:${artId}`,
        type: 'article',
        refId: artId,
        label: title,
        specialty,
        viewsCount: Number(art.views_count || 0),
        likesCount: Number(art.likes_count || 0),
        inboundLinksCount: 0,
        outboundLinksCount: 0,
        isOrphan: false,
      });

      // Edge to Specialty
      edges.push({
        id: `edge:art:${artId}-spec:${specialty}`,
        source: `article:${artId}`,
        target: `specialty:${specialty}`,
        type: 'belongs_to_specialty',
      });

      // Edges to Topics
      for (const topic of topics) {
        edges.push({
          id: `edge:art:${artId}-top:${topic}`,
          source: `article:${artId}`,
          target: `topic:${topic}`,
          type: 'tags_topic',
        });
      }
    }

    // Add Specialty nodes
    for (const spec of specialtySet) {
      nodes.push({
        id: `specialty:${spec}`,
        type: 'specialty',
        refId: spec,
        label: spec,
        inboundLinksCount: 0,
        outboundLinksCount: 0,
        isOrphan: false,
      });
    }

    // Add Topic nodes
    for (const top of topicSet) {
      nodes.push({
        id: `topic:${top}`,
        type: 'topic',
        refId: top,
        label: top,
        inboundLinksCount: 0,
        outboundLinksCount: 0,
        isOrphan: false,
      });
    }

    // Check for internal links and suggestions across articles
    let internalLinksCount = 0;
    let suggestionsCount = 0;

    for (let i = 0; i < rawArticles.length; i++) {
      const src = rawArticles[i];
      const srcBody = (src.body as string) || '';
      const srcId = src.post_id as string;

      for (let j = 0; j < rawArticles.length; j++) {
        if (i === j) continue;
        const tgt = rawArticles[j];
        const tgtId = tgt.post_id as string;
        const tgtTitle = tgt.title as string;

        if (tgtTitle && srcBody.includes(tgtTitle)) {
          internalLinksCount++;
          edges.push({
            id: `link:${srcId}->${tgtId}`,
            source: `article:${srcId}`,
            target: `article:${tgtId}`,
            type: 'internal_link',
            label: tgtTitle,
          });
        }
      }
    }

    return {
      nodes,
      edges,
      stats: {
        totalArticles: rawArticles.length,
        totalSpecialties: specialtySet.size,
        totalTopics: topicSet.size,
        totalInternalLinks: internalLinksCount,
        totalSuggestions: suggestionsCount,
        orphanArticlesCount: nodes.filter((n) => n.type === 'article' && n.inboundLinksCount === 0).length,
      },
    };
  }

  /**
   * Generates intelligent internal link suggestions for an article.
   */
  async getLinkSuggestions(sourceArticleId: string): Promise<LinkSuggestion[]> {
    const rawArticles = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT post_id, title, specialty, topics, body
       FROM community.community_posts
       WHERE status = 'PUBLISHED' AND post_type = 'ARTICLE'
       ORDER BY published_at DESC LIMIT 50`,
    );

    const source = rawArticles.find((a) => a.post_id === sourceArticleId);
    if (!source) return [];

    const sourceBody = (source.body as string) || '';
    const sourceSpecialty = (source.specialty as string) || '';
    const sourceTopics = new Set<string>((source.topics as string[]) || []);

    const suggestions: LinkSuggestion[] = [];

    for (const target of rawArticles) {
      if (target.post_id === sourceArticleId) continue;
      const targetId = target.post_id as string;
      const targetTitle = (target.title as string) || '';
      const targetSpecialty = (target.specialty as string) || '';
      const targetTopics = (target.topics as string[]) || [];

      // If already linked, skip
      if (sourceBody.includes(targetTitle)) continue;

      let score = 0;
      let matchReason = '';

      // Match specialty
      if (sourceSpecialty && sourceSpecialty === targetSpecialty) {
        score += 35;
        matchReason = `تطابق تخصص بالینی (${sourceSpecialty})`;
      }

      // Match topics
      let sharedTopicsCount = 0;
      for (const t of targetTopics) {
        if (sourceTopics.has(t)) {
          sharedTopicsCount++;
          score += 25;
        }
      }
      if (sharedTopicsCount > 0) {
        matchReason += (matchReason ? ' و ' : '') + `اشتراک در ${sharedTopicsCount} موضوع سلامت`;
      }

      // Keyword token overlap
      const targetTokens = tokenize(targetTitle).filter((tok) => tok.length > 3);
      let tokenMatches = 0;
      for (const tok of targetTokens) {
        if (countOccurrences(sourceBody, tok) > 0) {
          tokenMatches++;
          score += 15;
        }
      }

      if (score >= 40) {
        suggestions.push({
          id: `sug:${sourceArticleId}->${targetId}`,
          sourceArticleId,
          targetArticleId: targetId,
          targetTitle,
          targetSlug: targetId,
          targetSpecialty,
          suggestedAnchor: targetTitle,
          relevanceScore: Math.min(score, 100),
          reason: {
            fa: matchReason || 'ارتباط مفهومی و محتوایی نزدیک',
            en: 'High semantic and clinical topical overlap',
          },
        });
      }
    }

    return suggestions.sort((a, b) => b.relevanceScore - a.relevanceScore).slice(0, 10);
  }
}
