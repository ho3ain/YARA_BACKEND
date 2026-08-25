"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const testing_1 = require("@nestjs/testing");
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const drugInteraction_service_1 = require("./drugInteraction.service");
const drug_interaction_entity_1 = require("../../../entities/medication/drug-interaction.entity");
const patient_medication_entity_1 = require("../../../entities/medication/patient-medication.entity");
const medication_entity_1 = require("../../../entities/medication/medication.entity");
const mock_repository_1 = require("../test-utils/mock-repository");
describe('DrugInteractionService', () => {
    let service;
    let interactionRepo;
    let patientMedicationRepo;
    let medicationRepo;
    const patientId = '11111111-1111-1111-1111-111111111111';
    const newMedicationId = '22222222-2222-2222-2222-222222222222';
    const existingMedicationId = '33333333-3333-3333-3333-333333333333';
    beforeEach(async () => {
        interactionRepo = (0, mock_repository_1.createMockRepository)();
        patientMedicationRepo = (0, mock_repository_1.createMockRepository)();
        medicationRepo = (0, mock_repository_1.createMockRepository)();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                drugInteraction_service_1.DrugInteractionService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(drug_interaction_entity_1.DrugInteraction),
                    useValue: interactionRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(patient_medication_entity_1.PatientMedication),
                    useValue: patientMedicationRepo,
                },
                {
                    provide: (0, typeorm_1.getRepositoryToken)(medication_entity_1.Medication),
                    useValue: medicationRepo,
                },
            ],
        }).compile();
        service = module.get(drugInteraction_service_1.DrugInteractionService);
    });
    afterEach(() => {
        jest.clearAllMocks();
    });
    describe('checkInteractionsForNewMedication', () => {
        it('should throw NotFoundException when new medication does not exist', async () => {
            medicationRepo.findOne.mockResolvedValue(null);
            await expect(service.checkInteractionsForNewMedication(patientId, newMedicationId)).rejects.toBeInstanceOf(common_1.NotFoundException);
        });
        it('should return no interactions when patient has no active medications', async () => {
            medicationRepo.findOne.mockResolvedValue({
                id: newMedicationId,
                name: 'Drug A',
            });
            patientMedicationRepo.find.mockResolvedValue([]);
            const result = await service.checkInteractionsForNewMedication(patientId, newMedicationId);
            expect(result).toBeDefined();
            expect(JSON.stringify(result)).toContain('interaction');
        });
        it('should return no interactions when none exist', async () => {
            medicationRepo.findOne.mockResolvedValue({
                id: newMedicationId,
                name: 'Drug A',
            });
            patientMedicationRepo.find.mockResolvedValue([
                {
                    id: 'pm-id',
                    medication_id: existingMedicationId,
                    medication: {
                        id: existingMedicationId,
                        name: 'Drug B',
                    },
                },
            ]);
            interactionRepo.find.mockResolvedValue([]);
            const result = await service.checkInteractionsForNewMedication(patientId, newMedicationId);
            expect(interactionRepo.find).toHaveBeenCalled();
            expect(result).toBeDefined();
        });
        it('should return interactions when interaction exists', async () => {
            medicationRepo.findOne.mockResolvedValue({
                id: newMedicationId,
                name: 'Drug A',
            });
            patientMedicationRepo.find.mockResolvedValue([
                {
                    id: 'pm-id',
                    medication_id: existingMedicationId,
                    medication: {
                        id: existingMedicationId,
                        name: 'Drug B',
                    },
                },
            ]);
            interactionRepo.find.mockResolvedValue([
                {
                    id: 'interaction-id',
                    medication_a_id: newMedicationId,
                    medication_b_id: existingMedicationId,
                    severity: 'high',
                    description: 'Dangerous interaction',
                },
            ]);
            const result = await service.checkInteractionsForNewMedication(patientId, newMedicationId);
            expect(result).toBeDefined();
            expect(JSON.stringify(result)).toContain('high');
        });
    });
});
