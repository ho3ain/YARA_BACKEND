"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const symptomSubject_service_1 = require("./symptomSubject.service");
const common_1 = require("@nestjs/common");
describe('SymptomSubjectService', () => {
    const subject = new symptomSubject_service_1.SymptomSubjectService();
    it('accepts undefined or empty profile_id', () => {
        expect(subject.validateLegacyProfile('p1')).toBeNull();
        expect(subject.validateLegacyProfile('p1', null)).toBeNull();
        expect(subject.validateLegacyProfile('p1', '')).toBeNull();
    });
    it('accepts profile_id equal to patient_id', () => {
        expect(subject.validateLegacyProfile('p1', 'p1')).toBe('p1');
    });
    it('rejects profile_id different from patient_id', () => {
        expect(() => subject.validateLegacyProfile('p1', 'p2')).toThrow(common_1.BadRequestException);
    });
});
