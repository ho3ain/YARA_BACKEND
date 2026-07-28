import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, ILike } from 'typeorm';

import { Symptom } from '../../../entities/symptom/symptom.entity';
import { SymptomCategory } from '../../../entities/symptom/symptomCategory.entity';
import { SymptomAlias } from '../../../entities/symptom/symptomAlias.entity';

@Injectable()
export class SymptomCatalogService {
  constructor(
    @InjectRepository(Symptom)
    private readonly symptomRepo: Repository<Symptom>,

    @InjectRepository(SymptomCategory)
    private readonly categoryRepo: Repository<SymptomCategory>,

    @InjectRepository(SymptomAlias)
    private readonly aliasRepo: Repository<SymptomAlias>,

    private readonly dataSource: DataSource,
  ) {}

  /* ----------------------------------------
     Get All Symptoms
  -----------------------------------------*/
  async findAll(): Promise<Symptom[]> {
    return this.symptomRepo.find({
      relations: ['category', 'aliases'],
      order: { name: 'ASC' },
    });
  }

  /* ----------------------------------------
     Find by Category ID
  -----------------------------------------*/
  async findByCategory(categoryId: string): Promise<Symptom[]> {
    return this.symptomRepo.find({
      where: { category: { id: categoryId } },
      relations: ['category'],
      order: { name: 'ASC' },
    });
  }

  /* ----------------------------------------
     Search by Name or Alias
  -----------------------------------------*/
  async search(query: string): Promise<Symptom[]> {
    const symptoms = await this.symptomRepo.find({
      where: { name: ILike(`%${query}%`) },
      relations: ['category'],
    });

    const aliases = await this.aliasRepo.find({
      where: { alias: ILike(`%${query}%`) },
      relations: ['symptom'],
    });

    const aliasSymptoms = aliases.map((a) => a.symptom);

    const unique = new Map<string, Symptom>();
    [...symptoms, ...aliasSymptoms].forEach((s) => {
      unique.set(s.id, s);
    });

    return Array.from(unique.values());
  }

  /* ----------------------------------------
     Create Symptom (Transactional)
  -----------------------------------------*/
  async create(
    name: string,
    categoryId: string,
    description?: string,
    medical_code?: string,
    aliases?: string[],
  ): Promise<Symptom> {
    const exists = await this.symptomRepo.findOne({
      where: { name },
    });

    if (exists) throw new ConflictException('Symptom already exists');

    const category = await this.categoryRepo.findOne({
      where: { id: categoryId },
    });

    if (!category) throw new NotFoundException('Category not found');

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const symptom = queryRunner.manager.create(Symptom, {
        name,
        description,
        medical_code,
        category,
        is_custom: false,
      });

      const savedSymptom = await queryRunner.manager.save(symptom);

      if (aliases?.length) {
        const aliasEntities = aliases.map((a) =>
          queryRunner.manager.create(SymptomAlias, {
            alias: a,
            symptom: savedSymptom,
          }),
        );

        await queryRunner.manager.save(aliasEntities);
      }

      await queryRunner.commitTransaction();
      return savedSymptom;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }
}
