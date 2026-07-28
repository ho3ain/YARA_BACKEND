import { Queue } from 'bullmq';

export const SYMPTOM_QUEUE = 'symptom-analytics';

export enum SymptomJobType {
  LOG_CREATED = 'symptom-log-created',
  AGGREGATE = 'symptom-aggregate',
  GENERATE_INSIGHT = 'symptom-generate-insight',
}

export interface SymptomLogCreatedJob {
  profileId: string;
  logId: string;
}

export interface SymptomAggregateJob {
  profileId: string;
}

export interface SymptomInsightJob {
  profileId: string;
}
