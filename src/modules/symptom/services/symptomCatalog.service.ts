import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';

import {
  escapePersianSearchPattern,
  normalizePersianSearchText,
  normalizedPersianSearchSql,
  persianSearchTranslateParameters,
  tokenizePersianSearchText,
} from '../../../common/search/persian-search-normalization';
import { Symptom } from '../../../entities/symptom/symptom.entity';
import { SymptomCategory } from '../../../entities/symptom/symptomCategory.entity';
import { SymptomAlias } from '../../../entities/symptom/symptomAlias.entity';

/**
 * Optional narrowing shared by the catalog list and search endpoints.
 *
 * `limit`/`offset` keep large catalogs (502 symptoms + aliases at the time of
 * writing) from being transferred and rendered in every keystroke. Omitting
 * both keeps the historical full-catalog response, and the App's existing
 * treatment picker keeps working unchanged.
 */
export interface SymptomCatalogListOptions {
  categoryId?: string | null;
  limit?: number | null;
  offset?: number | null;
}

/** Public shape of a catalog category with its symptom count. */
export interface SymptomCategorySummary {
  id: string;
  name: string;
  symptom_count: number;
}

@Injectable()
export class SymptomCatalogService {
  constructor(
    @InjectRepository(Symptom)
    private readonly symptomRepo: Repository<Symptom>,

    @InjectRepository(SymptomCategory)
    private readonly categoryRepo: Repository<SymptomCategory>,

    private readonly dataSource: DataSource,
  ) {}

  /* ----------------------------------------
     Get All Symptoms
  -----------------------------------------*/
  async findAll(options: SymptomCatalogListOptions = {}): Promise<Symptom[]> {
    const categoryId = options.categoryId ?? null;
    const limit = options.limit ?? null;
    const offset = options.offset ?? null;

    if (!categoryId && limit === null && !offset) {
      return this.symptomRepo.find({
        relations: ['category', 'aliases'],
        order: { name: 'ASC' },
      });
    }

    const qb = this.symptomRepo
      .createQueryBuilder('symptom')
      .leftJoinAndSelect('symptom.category', 'category')
      .leftJoinAndSelect('symptom.aliases', 'symptom_alias');

    if (categoryId) {
      qb.andWhere('category.id = :symptomCategoryId', {
        symptomCategoryId: categoryId,
      });
    }
    qb.orderBy('symptom.name', 'ASC');
    // take/skip (not limit/offset) so the joined alias rows cannot truncate
    // a symptom mid-way.
    if (limit !== null) qb.take(limit);
    if (offset) qb.skip(offset);

    return qb.getMany();
  }

  /* ----------------------------------------
     List Categories With Symptom Counts
  -----------------------------------------*/
  async findCategories(): Promise<SymptomCategorySummary[]> {
    const rows = await this.categoryRepo
      .createQueryBuilder('category')
      .leftJoin('category.symptoms', 'symptom')
      .select('category.id', 'id')
      .addSelect('category.name', 'name')
      .addSelect('COUNT(symptom.id)', 'symptom_count')
      .groupBy('category.id')
      .addGroupBy('category.name')
      .orderBy('category.name', 'ASC')
      .getRawMany<{ id: string; name: string; symptom_count: string }>();

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      symptom_count: Number(row.symptom_count),
    }));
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
  async search(
    query?: string | null,
    options: SymptomCatalogListOptions = {},
  ): Promise<Symptom[]> {
    const tokens = tokenizePersianSearchText(
      normalizePersianSearchText(query),
    );
    if (tokens.length === 0) return this.findAll(options);

    const qb = this.symptomRepo
      .createQueryBuilder('symptom')
      .leftJoinAndSelect('symptom.category', 'category')
      .leftJoinAndSelect('symptom.aliases', 'symptom_alias')
      .setParameters(persianSearchTranslateParameters('symptomSearch'));

    const searchableColumns = [
      normalizedPersianSearchSql('symptom.name', 'symptomSearch'),
      normalizedPersianSearchSql('symptom_alias.alias', 'symptomSearch'),
      normalizedPersianSearchSql('symptom.medical_code', 'symptomSearch'),
    ];

    tokens.forEach((token, index) => {
      const parameter = `symptomSearchToken${index}`;
      const condition = searchableColumns
        .map((column) => `${column} ILIKE :${parameter} ESCAPE '\\'`)
        .join(' OR ');
      qb.andWhere(`(${condition})`, {
        [parameter]: `%${escapePersianSearchPattern(token)}%`,
      });
    });

    if (options.categoryId) {
      qb.andWhere('category.id = :symptomCategoryId', {
        symptomCategoryId: options.categoryId,
      });
    }

    qb.orderBy('symptom.name', 'ASC');
    if (options.limit !== undefined && options.limit !== null) {
      qb.take(options.limit);
    }
    if (options.offset) qb.skip(options.offset);

    return qb.getMany();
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
