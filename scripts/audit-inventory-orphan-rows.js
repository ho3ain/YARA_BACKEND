"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * NEW-08 Inventory Audit Script (READ-ONLY).
 *
 * Run with: npx ts-node scripts/audit-inventory-orphan-rows.ts
 *
 * This script does NOT modify any data. It only reports counts of
 * orphan/invalid rows in the pharmacy_inventory table that would
 * fail the new Epic 10 constraints when synchronize=true runs.
 *
 * Output: a JSON report printed to stdout.
 *
 * IMPORTANT: requires a reachable PostgreSQL with the dev
 * credentials in env. If the DB is not reachable, the script
 * exits with a non-zero code and an explanatory message.
 *
 * If counts are all 0, NEW-08 is RESOLVED and Epic 10 may be
 * committed. If any count is non-zero, Epic 10 is BLOCKED until
 * the orphans are resolved.
 */
require("reflect-metadata");
const typeorm_1 = require("typeorm");
const pharmacy_inventory_entity_1 = require("../src/entities/pharmacy/pharmacy-inventory.entity");
const pharmacy_entity_1 = require("../src/entities/pharmacy/pharmacy.entity");
const pharmacy_branch_entity_1 = require("../src/entities/pharmacy/pharmacy-branch.entity");
const medication_entity_1 = require("../src/entities/medication/medication.entity");
const dotenv_1 = require("dotenv");
(0, dotenv_1.config)();
async function main() {
    const ds = new typeorm_1.DataSource({
        type: 'postgres',
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT) || 5432,
        username: process.env.DB_USERNAME || 'postgres',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'salamat_application',
        entities: [pharmacy_inventory_entity_1.PharmacyInventory, pharmacy_entity_1.Pharmacy, pharmacy_branch_entity_1.PharmacyBranch, medication_entity_1.Medication],
        synchronize: false,
        logging: false,
    });
    let report;
    try {
        await ds.initialize();
    }
    catch (err) {
        report = {
            total_inventory_rows: null,
            null_pharmacy_id: null,
            invalid_pharmacy_fk: null,
            invalid_branch_fk: null,
            branch_in_wrong_pharmacy: null,
            duplicate_unique_constraint_violations: null,
            stock_invariant_violations: {
                total_negative: null,
                reserved_negative: null,
                dispensed_negative: null,
                threshold_negative: null,
                reserved_exceeds_total: null,
                dispensed_exceeds_total: null,
            },
            notes: `DB unreachable: ${err.message}`,
            db_reachable: false,
            new_constraint_safe: false,
        };
        console.log(JSON.stringify(report, null, 2));
        process.exit(2);
    }
    try {
        const inv = ds.getRepository(pharmacy_inventory_entity_1.PharmacyInventory);
        const ph = ds.getRepository(pharmacy_entity_1.Pharmacy);
        const br = ds.getRepository(pharmacy_branch_entity_1.PharmacyBranch);
        const total = await inv.count();
        const nullPharmacyId = await inv
            .createQueryBuilder('i')
            .where('i.pharmacy_id IS NULL')
            .getCount();
        // Invalid pharmacy FK: pharmacy_id is not null but doesn't exist.
        const validPharmacyIds = new Set((await ph.find({ select: ['pharmacy_id'] })).map((p) => p.pharmacy_id));
        const allRows = await inv.find();
        const invalidPharmacyFk = allRows.filter((r) => r.pharmacy_id !== null && !validPharmacyIds.has(r.pharmacy_id)).length;
        // Invalid branch FK.
        const validBranchIds = new Set((await br.find({ select: ['branch_id'] })).map((b) => b.branch_id));
        const invalidBranchFk = allRows.filter((r) => r.branch_id !== null && !validBranchIds.has(r.branch_id)).length;
        // Branch in wrong pharmacy.
        const branchMap = new Map((await br.find()).map((b) => [b.branch_id, b.pharmacy_id]));
        const branchInWrongPharmacy = allRows.filter((r) => r.branch_id !== null &&
            branchMap.has(r.branch_id) &&
            branchMap.get(r.branch_id) !== r.pharmacy_id).length;
        // Duplicate unique constraint (pharmacy_id, branch_id, medication_id, batch_number).
        const dupes = await inv
            .createQueryBuilder('i')
            .select('i.pharmacy_id', 'pharmacy_id')
            .addSelect('i.branch_id', 'branch_id')
            .addSelect('i.medication_id', 'medication_id')
            .addSelect('i.batch_number', 'batch_number')
            .addSelect('COUNT(*)', 'cnt')
            .groupBy('i.pharmacy_id')
            .addGroupBy('i.branch_id')
            .addGroupBy('i.medication_id')
            .addGroupBy('i.batch_number')
            .having('COUNT(*) > 1')
            .getRawMany();
        const duplicateCount = dupes.reduce((sum, r) => sum + (parseInt(r.cnt, 10) - 1), 0);
        // Stock invariants.
        const totalNeg = await inv
            .createQueryBuilder('i')
            .where('i.total_stock < 0')
            .getCount();
        const reservedNeg = await inv
            .createQueryBuilder('i')
            .where('i.reserved_stock < 0')
            .getCount();
        const dispensedNeg = await inv
            .createQueryBuilder('i')
            .where('i.dispensed_stock < 0')
            .getCount();
        const thresholdNeg = await inv
            .createQueryBuilder('i')
            .where('i.low_stock_threshold < 0')
            .getCount();
        const reservedExceeds = await inv
            .createQueryBuilder('i')
            .where('i.reserved_stock > i.total_stock')
            .getCount();
        const dispensedExceeds = await inv
            .createQueryBuilder('i')
            .where('i.dispensed_stock > i.total_stock')
            .getCount();
        const newConstraintSafe = nullPharmacyId === 0 &&
            invalidPharmacyFk === 0 &&
            invalidBranchFk === 0 &&
            branchInWrongPharmacy === 0 &&
            duplicateCount === 0 &&
            totalNeg === 0 &&
            reservedNeg === 0 &&
            dispensedNeg === 0 &&
            thresholdNeg === 0 &&
            reservedExceeds === 0 &&
            dispensedExceeds === 0;
        report = {
            total_inventory_rows: total,
            null_pharmacy_id: nullPharmacyId,
            invalid_pharmacy_fk: invalidPharmacyFk,
            invalid_branch_fk: invalidBranchFk,
            branch_in_wrong_pharmacy: branchInWrongPharmacy,
            duplicate_unique_constraint_violations: duplicateCount,
            stock_invariant_violations: {
                total_negative: totalNeg,
                reserved_negative: reservedNeg,
                dispensed_negative: dispensedNeg,
                threshold_negative: thresholdNeg,
                reserved_exceeds_total: reservedExceeds,
                dispensed_exceeds_total: dispensedExceeds,
            },
            notes: newConstraintSafe
                ? 'No orphan rows. New constraints are safe to apply.'
                : 'Orphan/invalid rows present. NEW-08 BLOCKED — see counts.',
            db_reachable: true,
            new_constraint_safe: newConstraintSafe,
        };
    }
    finally {
        await ds.destroy();
    }
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.new_constraint_safe ? 0 : 1);
}
main().catch((err) => {
    console.error('Audit script failed:', err);
    process.exit(2);
});
