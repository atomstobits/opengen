import type { GenerateInput, Job } from './index';

export interface ComparisonChild {
  input: GenerateInput;
  endpointRegion: string;
  providerId: string;
  estimatedMicros: number;
  ceilingMicros: number;
  notices: string[];
}

export interface ComparisonPlan {
  children: [ComparisonChild, ComparisonChild];
  estimatedMicros: number;
  ceilingMicros: number;
}

export interface ComparisonJob extends Job {
  executionTiming: { durationMs: number; source: 'gateway' | 'provider' } | null;
}

export interface ComparisonRun extends ComparisonPlan {
  id: string;
  admittedAt: string;
  jobs: ComparisonJob[];
}

export interface ComparisonSummary {
  id: string;
  admittedAt: string;
  routeIds: [string, string];
}
