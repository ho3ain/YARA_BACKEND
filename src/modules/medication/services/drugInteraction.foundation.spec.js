"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const drugInteraction_service_1 = require("./drugInteraction.service");
describe('canonicalMedicationPair', () => {
    it('stores both directions in one deterministic order', () => {
        expect((0, drugInteraction_service_1.canonicalMedicationPair)('b', 'a')).toEqual(['a', 'b']);
        expect((0, drugInteraction_service_1.canonicalMedicationPair)('a', 'b')).toEqual(['a', 'b']);
    });
    it('rejects a medication self-pair', () => {
        expect(() => (0, drugInteraction_service_1.canonicalMedicationPair)('a', 'a')).toThrow(common_1.BadRequestException);
    });
});
