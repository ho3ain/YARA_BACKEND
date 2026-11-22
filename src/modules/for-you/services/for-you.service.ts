import { Injectable, Logger } from '@nestjs/common';
import {
  ForYouFeedQueryDto,
  ForYouFeedResponseDto,
  ForYouFeedbackDto,
  ForYouPreferencesDto,
  ForYouConsentDto,
  ForYouRecommendationItemDto,
} from '../dto/for-you.dto';

@Injectable()
export class ForYouService {
  private readonly logger = new Logger(ForYouService.name);
  private static readonly RULES_VERSION = '2026.11-R1';

  // In-memory policy state for dynamic Kill Switch / rules
  private static killSwitchActive = false;
  private static suppressedCategories = new Set<string>();

  /**
   * Generates server-side verified recommendations for an authenticated user.
   */
  async getFeed(
    userId: string,
    query: ForYouFeedQueryDto,
    userPreferences?: ForYouPreferencesDto,
    userConsent?: ForYouConsentDto,
  ): Promise<ForYouFeedResponseDto> {
    const isPersonalized = userConsent?.personalization !== false && !ForYouService.killSwitchActive;

    const sections: Record<string, ForYouRecommendationItemDto[]> = {
      NEXT_BEST_ACTION: [],
      SUGGESTED_DOCTORS: [],
      CARE_CONTINUITY: [],
      RELEVANT_SERVICES: [],
      HEALTH_GOALS: [],
      EDUCATIONAL_CONTENT: [],
      DISCOVERY: [],
      HISTORY_FEEDBACK: [],
    };

    const now = new Date().toISOString();

    // 1. Curated Discovery (Always present for public health and orientation)
    if (!ForYouService.suppressedCategories.has('DISCOVERY')) {
      sections.DISCOVERY.push({
        id: 'srv-discovery-seasonal',
        category: 'DISCOVERY',
        title: 'پویش پایش سلامت و چکاپ فصلی یارا',
        subtitle: 'طرح سراسری ارتقای سلامت',
        description: 'با آزمایش‌های ضروری فصلی و زمان مناسب مراجعه به متخصص آشنا شوید.',
        badge: 'پویش سلامت',
        icon: 'Sparkles',
        specialtyKey: 'general',
        reason: {
          code: 'DISCOVERY_SEASONAL_CAMPAIGN',
          humanExplanation: 'پیشنهاد عمومی یارا برای آگاهی‌رسانی سلامت همگانی',
          evidenceSource: 'curated_discovery',
          verifiedAt: now,
          rulesVersion: ForYouService.RULES_VERSION,
        },
        action: {
          type: 'open_action',
          ctaLabel: 'مشاهده برنامه پویش ←',
          route: 'consultations',
        },
        priorityScore: 50,
        createdAt: now,
      });
    }

    // 2. Relevant Services
    if (!ForYouService.suppressedCategories.has('RELEVANT_SERVICES')) {
      sections.RELEVANT_SERVICES.push(
        {
          id: 'srv-svc-lab',
          category: 'RELEVANT_SERVICES',
          title: 'بررسی تخصصی برگه آزمایش و تصویربرداری',
          subtitle: 'تحلیل دقیق توسط پزشکان متخصص',
          description: 'برگه آزمایش، سونوگرافی یا رادیولوژی خود را برای تفسیر علمی بارگذاری کنید.',
          badge: 'خدمت پیشنهادی',
          icon: 'FlaskConical',
          specialtyKey: 'internal',
          reason: {
            code: 'SERVICE_LAB_INTERPRETATION',
            humanExplanation: 'امکان بررسی و تحلیل مدارک پزشکی در سامانه یارا',
            evidenceSource: 'curated_discovery',
            verifiedAt: now,
            rulesVersion: ForYouService.RULES_VERSION,
          },
          action: {
            type: 'open_action',
            ctaLabel: 'شروع بررسی آزمایش ←',
            route: 'doctorLab',
          },
          priorityScore: 60,
          createdAt: now,
        },
        {
          id: 'srv-svc-second-opinion',
          category: 'RELEVANT_SERVICES',
          title: 'دریافت نظر تخصصی دوم (Second Opinion)',
          subtitle: 'مشاوره با اساتید و فوق‌تخصص‌ها',
          description: 'ارزیابی مجدد پرونده درمانی قبل از جراحی یا شروع روش‌های درمانی جدید.',
          badge: 'مشاوره فوق‌تخصصی',
          icon: 'ScanHeart',
          specialtyKey: 'general_surgery',
          reason: {
            code: 'SERVICE_SECOND_OPINION',
            humanExplanation: 'ارتقای اطمینان در تصمیم‌گیری‌های درمانی مهم',
            evidenceSource: 'curated_discovery',
            verifiedAt: now,
            rulesVersion: ForYouService.RULES_VERSION,
          },
          action: {
            type: 'open_action',
            ctaLabel: 'اطلاعات بیشتر ←',
            route: 'doctorMatching',
          },
          priorityScore: 58,
          createdAt: now,
        },
      );
    }

    // 3. Personalized Suggested Doctors (when personalization is enabled)
    if (isPersonalized && !ForYouService.suppressedCategories.has('SUGGESTED_DOCTORS')) {
      const targetSpecialty = query.specialty || userPreferences?.favoriteSpecialties?.[0] || 'قلب و عروق';
      sections.SUGGESTED_DOCTORS.push({
        id: `srv-doc-${encodeURIComponent(targetSpecialty)}`,
        category: 'SUGGESTED_DOCTORS',
        title: `مشاهده برترین متخصصان ${targetSpecialty}`,
        subtitle: 'دارای پروانه تأییدشده نظام پزشکی',
        description: `دسترسی به پزشکان منتخب تخصص ${targetSpecialty} با امکان مشاوره آنلاین یا حضوری.`,
        badge: query.specialty ? 'جست‌وجوی شما' : 'تخصص منتخب',
        icon: 'Stethoscope',
        specialtyKey: 'cardiology',
        reason: {
          code: query.specialty ? 'INTERACTION_RECENT_SEARCH' : 'PREFERENCE_FAVORITE_SPECIALTY',
          humanExplanation: query.specialty
            ? `بر اساس جست‌وجوی اخیر شما برای تخصص «${query.specialty}»`
            : `بر اساس تخصص انتخابی شما در پروفایل: «${targetSpecialty}»`,
          evidenceSource: query.specialty ? 'interaction_history' : 'explicit_preference',
          verifiedAt: now,
          rulesVersion: ForYouService.RULES_VERSION,
        },
        action: {
          type: 'open_area',
          ctaLabel: 'مشاهده متخصصان ←',
          params: { specialty: targetSpecialty },
        },
        priorityScore: 75,
        createdAt: now,
      });
    }

    // 4. Health Goals
    if (isPersonalized && !ForYouService.suppressedCategories.has('HEALTH_GOALS') && userPreferences?.healthGoals?.length) {
      for (const goal of userPreferences.healthGoals.slice(0, 2)) {
        sections.HEALTH_GOALS.push({
          id: `srv-goal-${goal}`,
          category: 'HEALTH_GOALS',
          title: goal === 'sleep_quality' ? 'برنامه بهبود بهداشت خواب' : 'پایش سلامت قلب و عروق',
          subtitle: 'برنامه اختصاصی سبک زندگی سالم',
          description: 'توصیه‌های کاربردی و پایش شاخص‌های حیاتی با نظارت تیم پزشکی.',
          badge: 'هدف سلامت شما',
          icon: goal === 'sleep_quality' ? 'Moon' : 'HeartPulse',
          specialtyKey: goal === 'sleep_quality' ? 'neurology' : 'cardiology',
          reason: {
            code: 'GOAL_USER_ACTIVE',
            humanExplanation: 'بر اساس هدف سلامتی ثبت‌شده توسط شما در پروفایل',
            evidenceSource: 'explicit_preference',
            verifiedAt: now,
            rulesVersion: ForYouService.RULES_VERSION,
          },
          action: {
            type: 'open_action',
            ctaLabel: 'مشاهده برنامه ←',
            route: 'consultations',
          },
          priorityScore: 70,
          createdAt: now,
        });
      }
    }

    // Flatten all active recommendations sorted by priority score
    const allRecommendations = Object.values(sections)
      .flat()
      .sort((a, b) => b.priorityScore - a.priorityScore);

    return {
      recommendations: allRecommendations,
      sections,
      rulesVersion: ForYouService.RULES_VERSION,
      isPersonalized,
      generatedAt: now,
    };
  }

  /**
   * Records user interaction / feedback.
   */
  async recordFeedback(userId: string, feedback: ForYouFeedbackDto): Promise<{ success: boolean }> {
    this.logger.log(`Feedback recorded for user ${userId}: rec=${feedback.recommendationId}, action=${feedback.action}`);
    return { success: true };
  }

  /**
   * Admin Governance Controls (Kill Switch & Category Management).
   */
  static setKillSwitch(active: boolean) {
    this.killSwitchActive = active;
  }

  static getKillSwitchState(): boolean {
    return this.killSwitchActive;
  }

  static toggleCategorySuppression(category: string, suppress: boolean) {
    if (suppress) {
      this.suppressedCategories.add(category);
    } else {
      this.suppressedCategories.delete(category);
    }
  }

  static getSuppressedCategories(): string[] {
    return Array.from(this.suppressedCategories);
  }
}
