import { Injectable, BadRequestException } from '@nestjs/common';
import { DiscoveryEventType } from '../constants/community.constants';

export interface DiscoveryEventItem {
  event_id: string;
  user_id: string;
  event_type: DiscoveryEventType;
  target_type: 'TOPIC' | 'POST' | 'FEED' | 'SEARCH';
  target_id?: string;
  metadata?: Record<string, any>;
  occurred_at: Date;
  created_at: Date;
}

export interface RecordDiscoveryEventDto {
  event_type: DiscoveryEventType;
  target_type: 'TOPIC' | 'POST' | 'FEED' | 'SEARCH';
  target_id?: string;
  metadata?: Record<string, any>;
}

@Injectable()
export class CommunityDiscoveryEventsService {
  private events: DiscoveryEventItem[] = [];

  async recordEvent(userId: string, dto: RecordDiscoveryEventDto): Promise<{ success: boolean; event_id: string }> {
    if (!dto.event_type || !dto.target_type) {
      throw new BadRequestException('event_type and target_type are required');
    }

    // Sanitize metadata to prevent any PHI or sensitive leak
    const sanitizedMetadata: Record<string, any> = {};
    if (dto.metadata) {
      for (const [k, v] of Object.entries(dto.metadata)) {
        if (['national_id', 'phone', 'patient_name', 'clinical_note', 'prescription'].includes(k.toLowerCase())) {
          continue; // Strip PHI
        }
        sanitizedMetadata[k] = v;
      }
    }

    const event: DiscoveryEventItem = {
      event_id: `disc-ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId,
      event_type: dto.event_type,
      target_type: dto.target_type,
      target_id: dto.target_id,
      metadata: sanitizedMetadata,
      occurred_at: new Date(),
      created_at: new Date(),
    };

    this.events.push(event);

    // Keep memory footprint reasonable
    if (this.events.length > 5000) {
      this.events = this.events.slice(-3000);
    }

    return { success: true, event_id: event.event_id };
  }

  async getAnalyticsSummary(): Promise<{
    total_events: number;
    explore_opens: number;
    onboarding_completed: number;
    onboarding_skipped: number;
    topic_follows: number;
    content_impressions: number;
    content_saves: number;
  }> {
    return {
      total_events: this.events.length,
      explore_opens: this.events.filter((e) => e.event_type === DiscoveryEventType.EXPLORE_OPENED).length,
      onboarding_completed: this.events.filter((e) => e.event_type === DiscoveryEventType.ONBOARDING_COMPLETED).length,
      onboarding_skipped: this.events.filter((e) => e.event_type === DiscoveryEventType.ONBOARDING_SKIPPED).length,
      topic_follows: this.events.filter((e) => e.event_type === DiscoveryEventType.TOPIC_FOLLOWED).length,
      content_impressions: this.events.filter((e) => e.event_type === DiscoveryEventType.CONTENT_IMPRESSION).length,
      content_saves: this.events.filter((e) => e.event_type === DiscoveryEventType.CONTENT_SAVED).length,
    };
  }
}
