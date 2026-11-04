import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  ObjectLiteral,
  SelectQueryBuilder,
} from 'typeorm';

import {
  assertRuleValid,
  validateAudienceRule,
} from '../rules/audience-rule.validator';
import {
  AUDIENCE_PATIENT_JOIN,
  compileRuleToSql,
  needsPatientJoin,
} from '../rules/rule-sql-compiler';
import type { ContentAudienceRule } from '../entities/content-audience-rule.entity';
import type { CompiledRule } from '../rules/rule-sql-compiler';
import { RlsContextService } from '../../security/services/rls-context.service';

/**
 * How many readers a rule would reach, counted by the database.
 *
 * The count comes from one `COUNT(*)` over the reader base query with the
 * compiled rule applied — no row-by-row walk, and no sampling that would make
 * the number decorative. Because an estimate has to agree with what a reader
 * will actually be shown, both paths use the same compiled tree.
 *
 * What is returned is a *size and a shape*, never a list of people: `users`,
 * `patient_ids` and phone numbers stay out of this response. That is the whole
 * difference between a targeting estimate and an export tool, and it is why this
 * endpoint is admin-only, throttled and audited.
 */
export interface AudienceEstimate {
  estimated_count: number;
  breakdown_by_role: Array<{ role: string; count: number }>;
  warnings: string[];
  evaluated_at: string;
  /** How large the tested population was, so "3" can be read in context. */
  population_size: number;
  facts_used: string[];
}

const SMALL_AUDIENCE_WARNING_AT = 25;

@Injectable()
export class ContentAudienceEstimateService {
  private readonly logger = new Logger(ContentAudienceEstimateService.name);

  constructor(
    private readonly dataSource: DataSource,
    /**
     * The estimate is a background read of the whole population (RLS-BG-01), so
     * it runs in the named `content-targeting` system context. Without it the
     * medication/measurement joins would be filtered to nothing under a
     * least-privilege role and an empty audience would look like a real answer.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  /**
   * Runs a read as the targeting engine: the only context this class needs.
   *
   * The query builder is taken from the MANAGER, never from the DataSource:
   * `dataSource.createQueryBuilder()` checks out a fresh pooled connection and
   * would run outside the transaction that carries `app.rls_service`, which is
   * exactly the silent-empty-result failure this guards against.
   */
  private async asTargeting<T>(
    work: (source: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (!this.rls) return work(this.dataSource.manager);
    return this.rls.withService('content-targeting', (manager) =>
      work(manager),
    );
  }

  async estimateRule(rule: unknown): Promise<AudienceEstimate> {
    const validation = validateAudienceRule(rule);
    if (validation.errors.length) {
      throw new BadRequestException({
        error_code: 'AUDIENCE_RULE_INVALID',
        details: validation.errors,
      });
    }
    const node = assertRuleValid(validation);
    const compiled = compileRuleToSql(node);

    const population = await this.asTargeting((source) =>
      source
        .createQueryBuilder()
        .select('COUNT(*)', 'count')
        .from('auth.users', 'u')
        .where("LOWER(u.status) = 'active'")
        .getRawOne<{ count: string }>(),
    );
    const populationSize = Number(population?.count ?? 0);

    // The count is DISTINCT over the user id on purpose: a rule that reads through
    // the patient profile joins it, and a reader must still be counted once, not
    // once per profile row. Same tree, same parameters, same joins as the feed.
    const rows = await this.asTargeting((source) =>
      this.applyJoins(
        source
          .createQueryBuilder()
          .select('LOWER(u.role)', 'role')
          .addSelect('COUNT(DISTINCT u.user_id)', 'count')
          .from('auth.users', 'u')
          .where("LOWER(u.status) = 'active'")
          .andWhere(compiled.sql, compiled.params),
        compiled,
      )
        .groupBy('LOWER(u.role)')
        .orderBy('COUNT(*)', 'DESC')
        .getRawMany<{ role: string; count: string }>(),
    );

    const breakdown = rows.map((row) => ({
      role: String(row.role),
      count: Number(row.count),
    }));
    const estimatedCount = breakdown.reduce((sum, row) => sum + row.count, 0);

    const warnings: string[] = validation.warnings.map(String);
    if (estimatedCount === 0) {
      warnings.push(
        'AUDIENCE_EMPTY: no active account matches this rule, so publishing it would reach nobody',
      );
    } else if (estimatedCount <= SMALL_AUDIENCE_WARNING_AT) {
      warnings.push(
        `AUDIENCE_SMALL: only ${estimatedCount} active account(s) match; a rule this narrow is usually a typo in an id`,
      );
    }
    if (populationSize > 0 && estimatedCount / populationSize > 0.9) {
      warnings.push(
        'AUDIENCE_BROAD: the rule covers almost every active account; check whether a targeting rule was intended at all',
      );
    }

    return {
      estimated_count: estimatedCount,
      breakdown_by_role: breakdown,
      warnings,
      evaluated_at: new Date().toISOString(),
      population_size: populationSize,
      facts_used: compiled.facts,
    };
  }

  /** Estimate for a saved rule, with the same warnings, for the admin list view. */
  async estimateForRuleRow(
    row: ContentAudienceRule,
  ): Promise<AudienceEstimate> {
    if (!row?.rule) {
      throw new BadRequestException('AUDIENCE_RULE_MISSING');
    }
    return this.estimateRule(row.rule);
  }

  /** Add the joins the compiled rule asked for. Kept next to the query it protects. */
  private applyJoins<T extends SelectQueryBuilder<ObjectLiteral>>(
    qb: T,
    compiled: CompiledRule,
  ): T {
    if (!needsPatientJoin(compiled)) {
      return qb;
    }
    return qb.leftJoin(
      `(${AUDIENCE_PATIENT_JOIN.subquery})`,
      AUDIENCE_PATIENT_JOIN.alias,
      AUDIENCE_PATIENT_JOIN.condition,
    );
  }
}
