"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const refillRequest_service_1 = require("./refillRequest.service");
function createService(transaction) {
    const refillRepo = { exist: jest.fn().mockResolvedValue(false) };
    return new refillRequest_service_1.RefillRequestService(refillRepo, {}, {
        getPatientMedicationOrFail: jest.fn().mockResolvedValue({
            patient_medication_id: 'pm1',
            is_active: true,
        }),
    }, { cancelReminderByEntity: jest.fn() }, { transaction });
}
describe('RefillRequest pending contract', () => {
    it('creates an unassigned pending refill when pharmacy is omitted', async () => {
        const manager = {
            create: jest.fn((_entity, value) => value),
            save: jest.fn((_entity, value) => Promise.resolve({ id: 'r1', ...value })),
            findOne: jest.fn().mockResolvedValue(null),
        };
        const transaction = jest.fn(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
        (callback) => callback(manager));
        const service = createService(transaction);
        await expect(service.createRefillRequest('p1', { patient_medication_id: 'pm1' })).resolves.toEqual(expect.objectContaining({ id: 'r1', pharmacy_id: null }));
    });
    it('maps a concurrent pending unique violation to ConflictException', async () => {
        const transaction = jest.fn().mockRejectedValue({
            code: '23505',
            constraint: 'UQ_refill_requests_pending_patient_medication',
        });
        const service = createService(transaction);
        await expect(service.createRefillRequest('p1', { patient_medication_id: 'pm1' })).rejects.toThrow(common_1.ConflictException);
    });
});
