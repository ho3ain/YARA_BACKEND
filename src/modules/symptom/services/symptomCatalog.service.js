"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomCatalogService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const symptom_entity_1 = require("../../../entities/symptom/symptom.entity");
const symptomCategory_entity_1 = require("../../../entities/symptom/symptomCategory.entity");
const symptomAlias_entity_1 = require("../../../entities/symptom/symptomAlias.entity");
let SymptomCatalogService = class SymptomCatalogService {
    constructor(symptomRepo, categoryRepo, aliasRepo, dataSource) {
        this.symptomRepo = symptomRepo;
        this.categoryRepo = categoryRepo;
        this.aliasRepo = aliasRepo;
        this.dataSource = dataSource;
    }
    /* ----------------------------------------
       Get All Symptoms
    -----------------------------------------*/
    async findAll() {
        return this.symptomRepo.find({
            relations: ['category', 'aliases'],
            order: { name: 'ASC' },
        });
    }
    /* ----------------------------------------
       Find by Category ID
    -----------------------------------------*/
    async findByCategory(categoryId) {
        return this.symptomRepo.find({
            where: { category: { id: categoryId } },
            relations: ['category'],
            order: { name: 'ASC' },
        });
    }
    /* ----------------------------------------
       Search by Name or Alias
    -----------------------------------------*/
    async search(query) {
        const symptoms = await this.symptomRepo.find({
            where: { name: (0, typeorm_2.ILike)(`%${query}%`) },
            relations: ['category'],
        });
        const aliases = await this.aliasRepo.find({
            where: { alias: (0, typeorm_2.ILike)(`%${query}%`) },
            relations: ['symptom'],
        });
        const aliasSymptoms = aliases.map((a) => a.symptom);
        const unique = new Map();
        [...symptoms, ...aliasSymptoms].forEach((s) => {
            unique.set(s.id, s);
        });
        return Array.from(unique.values());
    }
    /* ----------------------------------------
       Create Symptom (Transactional)
    -----------------------------------------*/
    async create(name, categoryId, description, medical_code, aliases) {
        const exists = await this.symptomRepo.findOne({
            where: { name },
        });
        if (exists)
            throw new common_1.ConflictException('Symptom already exists');
        const category = await this.categoryRepo.findOne({
            where: { id: categoryId },
        });
        if (!category)
            throw new common_1.NotFoundException('Category not found');
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        try {
            const symptom = queryRunner.manager.create(symptom_entity_1.Symptom, {
                name,
                description,
                medical_code,
                category,
                is_custom: false,
            });
            const savedSymptom = await queryRunner.manager.save(symptom);
            if (aliases?.length) {
                const aliasEntities = aliases.map((a) => queryRunner.manager.create(symptomAlias_entity_1.SymptomAlias, {
                    alias: a,
                    symptom: savedSymptom,
                }));
                await queryRunner.manager.save(aliasEntities);
            }
            await queryRunner.commitTransaction();
            return savedSymptom;
        }
        catch (err) {
            await queryRunner.rollbackTransaction();
            throw err;
        }
        finally {
            await queryRunner.release();
        }
    }
};
exports.SymptomCatalogService = SymptomCatalogService;
exports.SymptomCatalogService = SymptomCatalogService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(symptom_entity_1.Symptom)),
    __param(1, (0, typeorm_1.InjectRepository)(symptomCategory_entity_1.SymptomCategory)),
    __param(2, (0, typeorm_1.InjectRepository)(symptomAlias_entity_1.SymptomAlias)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.DataSource])
], SymptomCatalogService);
