import { Injectable } from '@nestjs/common';
import { PostStatus, PostType } from '../constants/community.constants';

export interface SeoPublicMetadata {
  title: string;
  metaDescription: string;
  canonicalUrl: string;
  robots: string;
  isIndexable: boolean;
  og: {
    title: string;
    description: string;
    imageUrl?: string | null;
    url: string;
    type: 'article' | 'website';
    siteName: string;
    locale: string;
  };
  twitterCard: 'summary' | 'summary_large_image';
  jsonLd: Array<Record<string, unknown>>;
  breadcrumbs: Array<{ name: string; url: string }>;
}

export interface PostSeoInput {
  postId: string;
  title: string;
  summary?: string | null;
  slug?: string | null;
  postType: PostType | string;
  status: PostStatus | string;
  featuredImageUrl?: string | null;
  authorName?: string;
  authorSpecialty?: string;
  authorProfileUrl?: string;
  reviewerName?: string;
  reviewerSpecialty?: string;
  reviewerProfileUrl?: string;
  publishedAt?: string | Date;
  updatedAt?: string | Date;
  specialty?: string | null;
  topics?: string[];
  readingTimeMinutes?: number;
  isQualityApproved?: boolean;
  isSafetyApproved?: boolean;
  isSeoApproved?: boolean;
}

const BASE_URL = 'https://yara.health';

@Injectable()
export class CommunitySeoService {
  /**
   * Evaluates comprehensive multi-gate indexability policy:
   * Indexable = Public AND Published AND Eligible Type (ARTICLE) AND Quality Approved AND Safety Approved AND SEO Approved.
   */
  isIndexable(input: PostSeoInput): boolean {
    const isArticle = input.postType === PostType.ARTICLE;
    const isPublished = input.status === PostStatus.PUBLISHED;
    const isQualityApproved = input.isQualityApproved !== false;
    const isSafetyApproved = input.isSafetyApproved !== false;
    const isSeoApproved = input.isSeoApproved !== false;

    return isArticle && isPublished && isQualityApproved && isSafetyApproved && isSeoApproved;
  }

  /**
   * Generates public metadata, JSON-LD Schema, OpenGraph, and Indexing tags for a community post.
   */
  generatePublicMetadata(input: PostSeoInput): SeoPublicMetadata {
    const indexable = this.isIndexable(input);
    const isArticle = input.postType === PostType.ARTICLE;

    const robots = indexable ? 'index, follow' : 'noindex, nofollow';
    const postSlug = input.slug || input.postId;
    const path = isArticle ? `/articles/${postSlug}` : `/community/posts/${postSlug}`;
    const canonicalUrl = `${BASE_URL}${path}`;

    const title = input.title ? `${input.title} | دانشنامه سلامت یارا` : 'دانشنامه سلامت یارا';
    const description =
      input.summary ||
      'راهنمای سلامت و مقالات علمی تخصصی تأییدشده توسط پزشکان و متخصصان در پلتفرم جامع سلامت یارا.';

    const ogImage = input.featuredImageUrl || `${BASE_URL}/assets/og-default-medical.png`;

    const breadcrumbs = [
      { name: 'خانه', url: `${BASE_URL}` },
      { name: 'دانش سلامت', url: `${BASE_URL}/articles` },
    ];
    if (input.specialty) {
      breadcrumbs.push({
        name: input.specialty,
        url: `${BASE_URL}/articles?specialty=${encodeURIComponent(input.specialty)}`,
      });
    }
    breadcrumbs.push({ name: input.title || 'مقاله', url: canonicalUrl });

    // 1. JSON-LD BreadcrumbList
    const breadcrumbSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbs.map((b, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: b.name,
        item: b.url,
      })),
    };

    // 2. JSON-LD MedicalWebPage / Article
    const articleSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': isArticle ? 'MedicalWebPage' : 'Article',
      headline: input.title || 'مطلب دانشنامه یارا',
      description,
      url: canonicalUrl,
      mainEntityOfPage: canonicalUrl,
      inLanguage: 'fa-IR',
      datePublished: input.publishedAt ? new Date(input.publishedAt).toISOString() : new Date().toISOString(),
      dateModified: input.updatedAt ? new Date(input.updatedAt).toISOString() : new Date().toISOString(),
      image: ogImage,
      publisher: {
        '@type': 'Organization',
        name: 'YARA Health Platform (یارا)',
        url: BASE_URL,
        logo: {
          '@type': 'ImageObject',
          url: `${BASE_URL}/assets/logo-yara.png`,
        },
      },
    };

    if (input.authorName) {
      articleSchema.author = {
        '@type': 'Person',
        name: input.authorName,
        jobTitle: input.authorSpecialty || 'متخصص سلامت',
        url: input.authorProfileUrl || `${BASE_URL}/doctors`,
      };
    }

    if (input.reviewerName) {
      articleSchema.reviewedBy = {
        '@type': 'Person',
        name: input.reviewerName,
        jobTitle: input.reviewerSpecialty || 'داور علمی تخصصی',
        url: input.reviewerProfileUrl || `${BASE_URL}/doctors`,
      };
    }

    if (input.specialty) {
      articleSchema.about = {
        '@type': 'MedicalSpecialty',
        name: input.specialty,
      };
    }

    return {
      title,
      metaDescription: description,
      canonicalUrl,
      robots,
      isIndexable: indexable,
      og: {
        title,
        description,
        imageUrl: ogImage,
        url: canonicalUrl,
        type: isArticle ? 'article' : 'website',
        siteName: 'پلتفرم جامع سلامت یارا',
        locale: 'fa_IR',
      },
      twitterCard: 'summary_large_image',
      jsonLd: [breadcrumbSchema, articleSchema],
      breadcrumbs,
    };
  }
}
