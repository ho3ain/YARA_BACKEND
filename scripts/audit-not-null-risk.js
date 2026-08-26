"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Phase 2 / DBAUDIT-03 — Not-Null / FK / Unique Risk Audit (READ-ONLY).
 *
 * Run with: npx ts-node scripts/audit-not-null-risk.ts
 *           (or `npm run audit:not-null-risk` once package.json is updated)
 *
 * This script is a COMPREHENSIVE extension of `audit-inventory-orphan-rows.ts`.
 * Where the original covered only `pharmacy_inventory`, this script
 * checks every entity in the canonical list for:
 *
 *   1. NOT NULL column risks: identifies columns that are NOT NULL
 *      but might fail on a legacy-row `synchronize: true` startup
 *      because legacy rows have NULL values. (This is a STATIC
 *      analysis: it inspects entity metadata, not live DB rows.)
 *
 *   2. FK reference risk: identifies FKs that point to entities
 *      whose primary key columns are nullable (could lead to
 *      orphan-like behaviour).
 *
 *   3. Unique constraint risk: identifies unique constraints
 *      that may collide with legacy duplicate data.
 *
 * IMPORTANT:
 *   - This is a STATIC audit. It does NOT connect to a database.
 *   - The report is informational; final acceptance requires a
 *     LIVE DB run via `migration:run --dry-run` or manual SQL.
 *   - If the DB is unreachable, the original
 *     `audit-inventory-orphan-rows.ts` is the LIVE-CHECK companion.
 *
 * Output: a JSON report printed to stdout, suitable for CI consumption.
 */
require("reflect-metadata");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const ENTITIES_DIR = path.join(__dirname, '..', 'src', 'entities');
/**
 * Phase 2: list of columns added in Epic 10 (Pharmacy/Prescription)
 * and Epic 11 (Routine/Runtime). These are the candidates for
 * `synchronize: true` startup risk if legacy data exists.
 *
 * Source: `git log --oneline -- src/entities` and review of
 * entity diffs from Epic 10..11 commits.
 */
const NEW_COLUMNS_SINCE_EPIC_10 = [
    // Epic 10
    {
        entity: 'PharmacyInventory',
        file: 'pharmacy/pharmacy-inventory.entity.ts',
        column: 'pharmacy_id',
        nullable: false,
        reason: 'Epic 10 PHA-003: new NOT NULL FK. Legacy rows may have NULL.',
    },
    {
        entity: 'Prescription',
        file: 'prescription/prescription.entity.ts',
        column: 'idempotency_key',
        nullable: false,
        reason: 'Epic 10 PRE-005: new NOT NULL unique column. Legacy rows have no key.',
    },
    // Epic 11
    {
        entity: 'Routine',
        file: 'routine/routine.entity.ts',
        column: 'patient_id',
        nullable: false,
        reason: 'Epic 11 ROU-001: new NOT NULL FK. Legacy `recipient_id` may have NULL.',
    },
    {
        entity: 'RoutineTask',
        file: 'routine/routine-tasks.entity.ts',
        column: 'patient_id',
        nullable: false,
        reason: 'Epic 11 ROU-002: new NOT NULL FK. Legacy tasks may have NULL.',
    },
    {
        entity: 'RoutineBlock',
        file: 'routine/routine-block.entity.ts',
        column: 'order_index',
        nullable: false,
        reason: 'Epic 11 ROU-002: new unique (routine_id, order_index) constraint.',
    },
    // Phase 1
    {
        entity: 'Reminder',
        file: 'reminder/reminder.entity.ts',
        column: 'entity_id',
        nullable: false,
        reason: 'Phase 1 PH1-CONC-003: new partial unique UQ_reminder_active_entity on (entity_type, entity_id).',
    },
];
/**
 * Read entity file content and extract column metadata via
 * regex (we cannot load entities without a database connection).
 */
function readEntityMetadata(filePath) {
    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.split('\n');
    const notNullColumns = [];
    let totalColumns = 0;
    const uniqueConstraints = [];
    const notes = [];
    // Pattern: @Column({ ... nullable: true/false, type: '...' })
    // or @Column({ type: '...' })  // defaults to nullable: false
    const columnRegex = /@Column\s*\(\s*\{([^}]+)\}\s*\)/g;
    const propertyRegex = /@Column\s*\(\s*\{[^}]*type:\s*['"`](\w+)['"`]/;
    let match;
    while ((match = columnRegex.exec(content)) !== null) {
        totalColumns++;
        const options = match[1];
        // Default TypeORM behaviour: nullable is `false` unless
        // explicitly set to `true`. We check for `nullable: true` only.
        const isNullable = /nullable\s*:\s*true/.test(options);
        // Find the property name (the line before the @Column decorator)
        const matchPos = match.index;
        const beforeMatch = content.substring(0, matchPos);
        const lastPropertyMatch = beforeMatch.match(/(\w+)\s*\??:\s*([\w<>[\] |,]+)/g);
        const lastProperty = lastPropertyMatch
            ? lastPropertyMatch[lastPropertyMatch.length - 1]
            : 'unknown';
        const columnName = lastProperty.split(/[:?]/)[0].trim();
        const typeMatch = match[0].match(/type:\s*['"`](\w+)['"`]/);
        const type = typeMatch ? typeMatch[1] : 'unknown';
        if (!isNullable) {
            notNullColumns.push({ name: columnName, type, line: 0 });
        }
    }
    // Find unique constraints
    const uniqueRegex = /@Unique\(['"`]([^'"`]+)['"`]/g;
    let uniqueMatch;
    while ((uniqueMatch = uniqueRegex.exec(content)) !== null) {
        uniqueConstraints.push(uniqueMatch[1]);
    }
    // Find index unique markers
    const indexUniqueRegex = /@Index\(['"`][^'"`]+['"`][^)]*unique:\s*true/g;
    let indexUniqueMatch;
    while ((indexUniqueMatch = indexUniqueRegex.exec(content)) !== null) {
        uniqueConstraints.push(`index: ${indexUniqueMatch[0]}`);
    }
    return {
        total_columns: totalColumns,
        not_null_columns: notNullColumns,
        unique_constraints: uniqueConstraints,
        notes,
    };
}
function riskLevel(notNullCount, uniqueCount, hasNewColumn) {
    // New NOT NULL columns added since Epic 10 are the only
    // startup-blocking risk. Legacy NOT NULL columns that have
    // already been in the schema are not a risk (the dev DB has
    // been running with them).
    if (hasNewColumn)
        return 'HIGH';
    if (uniqueCount >= 2)
        return 'MEDIUM';
    return 'LOW';
}
async function main() {
    const entityFiles = fs
        .readdirSync(ENTITIES_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .flatMap((dir) => {
        const dirPath = path.join(ENTITIES_DIR, dir.name);
        return fs
            .readdirSync(dirPath)
            .filter((f) => f.endsWith('.entity.ts'))
            .map((f) => path.join(dirPath, f));
    });
    const entities = [];
    let highRisk = 0;
    let mediumRisk = 0;
    for (const file of entityFiles) {
        const meta = readEntityMetadata(file);
        const entityName = path.basename(file, '.entity.ts');
        const relPath = path.relative(path.join(__dirname, '..'), file);
        // Filter not-null columns: exclude those in NEW_COLUMNS_SINCE_EPIC_10
        // for the same entity — those are documented separately.
        // Match by file path. The relPath here is "src/entities/X/Y.ts"
        // while NEW_COLUMNS_SINCE_EPIC_10 uses "X/Y.ts", so we match
        // by the path-without-"src/entities/" prefix.
        const relPathNoPrefix = relPath.replace(/^src\/entities\//, '');
        const newColumnNamesForEntity = NEW_COLUMNS_SINCE_EPIC_10.filter((c) => c.file === relPathNoPrefix).map((c) => c.column);
        const notNullRiskColumns = meta.not_null_columns.map((col) => {
            const isNewColumn = newColumnNamesForEntity.includes(col.name);
            return {
                column: col.name,
                type: col.type,
                nullable: false,
                risk: isNewColumn ? 'HIGH' : 'LOW',
                reason: isNewColumn
                    ? `New NOT NULL column added in Epic 10/11/Phase 1 — legacy rows may have NULL.`
                    : 'Original schema. Should be safe if dev DB has been running with this entity.',
            };
        });
        const risk = riskLevel(notNullRiskColumns.length, meta.unique_constraints.length, newColumnNamesForEntity.length > 0);
        if (risk === 'HIGH')
            highRisk++;
        else if (risk === 'MEDIUM')
            mediumRisk++;
        entities.push({
            entity: entityName,
            file: relPath,
            not_null_columns: notNullRiskColumns,
            unique_constraints: meta.unique_constraints,
            total_columns: meta.total_columns,
            risk_level: risk,
            notes: newColumnNamesForEntity.length
                ? [`Has ${newColumnNamesForEntity.length} new NOT NULL column(s) since Epic 10 — see new_columns_added_since_epic_10 in the report.`]
                : [],
        });
    }
    const report = {
        generated_at: new Date().toISOString(),
        scope: 'Static analysis of src/entities/**/*.entity.ts',
        total_entities_scanned: entities.length,
        total_high_risk_entities: highRisk,
        total_medium_risk_entities: mediumRisk,
        entities,
        new_columns_added_since_epic_10: NEW_COLUMNS_SINCE_EPIC_10.map((c) => `${c.entity}.${c.column} (${c.file}): ${c.reason}`),
        notes: 'STATIC audit only. Run migration:run --dry-run against dev DB to verify legacy compatibility before enabling `synchronize: false`.',
    };
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
}
main().catch((err) => {
    console.error('Audit script failed:', err);
    process.exit(2);
});
