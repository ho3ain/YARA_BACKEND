"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const rls_initializer_service_1 = require("./rls-initializer.service");
describe('Measurement RLS policy contract', () => {
    it('protects records by Patient and components through their Record', async () => {
        const query = jest
            .fn()
            .mockResolvedValue(undefined);
        const service = new rls_initializer_service_1.RlsInitializerService({
            query,
        });
        await service.onModuleInit();
        const sql = String(query.mock.calls[0][0]);
        expect(sql).toContain('measurement_patient_all_v2');
        expect(sql).toContain('measurement_caregiver_read_v2');
        expect(sql).toContain("'view_measurements' = ANY(pc.permissions)");
        expect(sql).toContain("'edit_measurements' = ANY(pc.permissions)");
        expect(sql).toContain('measurement.record_components');
        expect(sql).toContain('record_components.measurement_record_id');
    });
});
