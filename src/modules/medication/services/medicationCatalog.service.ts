import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RlsContextService } from '../../security/services/rls-context.service';
import { Repository } from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

import { ListMedicationsQueryDto } from '../dto/list-medications-query.dto';
import { CreateMedicationDto } from '../dto/create-medication.dto';
import { UpdateMedicationDto } from '../dto/update-medication.dto';
import {
  escapeMedicationSearchPattern,
  MEDICATION_SEARCH_TRANSLATE_PARAMETERS,
  normalizeMedicationSearchText,
  normalizedMedicationSearchSql,
  tokenizeMedicationSearchText,
} from './medicationCatalogSearch';

@Injectable()
export class MedicationCatalogService {
  constructor(
    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,

    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,

    private readonly rls: RlsContextService,
  ) {}

  async getMedicationOrFail(id: string) {
    const med = await this.medicationRepo.findOne({
      where: { medication_id: id },
    });

    if (!med) {
      throw new NotFoundException('Medication not found');
    }

    return med;
  }

  /** Curated associations only; never infer indications from drug names. */
  async listIndications(medicationId: string) {
    await this.getMedicationOrFail(medicationId);
    const rows: unknown = await this.medicationRepo.manager.query(
      `SELECT c.condition_id, c.name, c.category
       FROM medication.medication_indications i
       JOIN medication.medical_conditions c ON c.condition_id = i.condition_id
       WHERE i.medication_id = $1
       ORDER BY c.name, c.condition_id`,
      [medicationId],
    );
    return rows as {
      condition_id: string;
      name: string;
      category: string | null;
    }[];
  }

  async listMedications(query: ListMedicationsQueryDto) {
    const {
      q,
      brand,
      dosageForm,
      limit = 20,
      offset = 0,
      orderBy = 'name',
      orderDir = 'ASC',
    } = query;

    const allowedOrderFields = [
      'name',
      'brand_name',
      'dosage_form',
      'strength',
      'created_at',
      'updated_at',
    ];

    const safeOrderBy = allowedOrderFields.includes(orderBy) ? orderBy : 'name';

    const safeOrderDir = orderDir === 'DESC' ? 'DESC' : 'ASC';

    const qb = this.medicationRepo.createQueryBuilder('m');
    const normalizedQuery = normalizeMedicationSearchText(q);
    const searchTokens = tokenizeMedicationSearchText(normalizedQuery);

    const normalizedName = normalizedMedicationSearchSql('m.name');
    const normalizedGenericName =
      normalizedMedicationSearchSql('m.generic_name');
    const normalizedBrandName = normalizedMedicationSearchSql('m.brand_name');
    const normalizedManufacturer =
      normalizedMedicationSearchSql('m.manufacturer');
    const normalizedDosageForm = normalizedMedicationSearchSql('m.dosage_form');
    const normalizedStrength = normalizedMedicationSearchSql('m.strength');

    if (searchTokens.length > 0) {
      const searchableText = `concat_ws(' ', ${normalizedName}, ${normalizedGenericName}, ${normalizedBrandName}, ${normalizedManufacturer}, ${normalizedStrength}, ${normalizedDosageForm})`;
      const escapedQuery = escapeMedicationSearchPattern(normalizedQuery);

      const firstSearchToken = searchTokens[0];
      const escapedFirstToken = escapeMedicationSearchPattern(firstSearchToken);
      qb.setParameter('medicationSearchExact', normalizedQuery);
      qb.setParameter('medicationSearchPrefix', `${escapedQuery}%`);
      qb.setParameter('medicationSearchContains', `%${escapedQuery}%`);
      qb.setParameter('medicationSearchFirstToken', firstSearchToken);
      qb.setParameter(
        'medicationSearchFirstTokenPrefix',
        `${escapedFirstToken}%`,
      );
      qb.setParameter(
        'medicationSearchFirstTokenContains',
        `%${escapedFirstToken}%`,
      );

      // Every token must match somewhere in the combined catalog identity.
      // That makes natural wizard searches such as the Persian/English name
      // plus a strength work without treating spaces as a literal phrase that
      // has to exist inside one individual column.
      searchTokens.forEach((token, index) => {
        const parameter = `medicationSearchToken${index}`;
        qb.andWhere(`${searchableText} ILIKE :${parameter} ESCAPE '\\'`, {
          ...MEDICATION_SEARCH_TRANSLATE_PARAMETERS,
          [parameter]: `%${escapeMedicationSearchPattern(token)}%`,
        });
      });
    }

    const normalizedBrand = normalizeMedicationSearchText(brand);
    if (normalizedBrand) {
      qb.andWhere(`${normalizedBrandName} ILIKE :brand ESCAPE '\\'`, {
        ...MEDICATION_SEARCH_TRANSLATE_PARAMETERS,
        brand: `%${escapeMedicationSearchPattern(normalizedBrand)}%`,
      });
    }

    const normalizedDosageFormFilter =
      normalizeMedicationSearchText(dosageForm);
    if (normalizedDosageFormFilter) {
      qb.andWhere(`${normalizedDosageForm} = :dosageForm`, {
        ...MEDICATION_SEARCH_TRANSLATE_PARAMETERS,
        dosageForm: normalizedDosageFormFilter,
      });
    }

    if (
      searchTokens.length > 0 &&
      safeOrderBy === 'name' &&
      safeOrderDir === 'ASC'
    ) {
      // An exact or prefix match on the display/generic name should not be
      // pushed out of the App's first 20 results by unrelated substring or
      // strength-only matches. All remaining ties are deterministic so a
      // named medication's strengths/forms do not jump between searches.
      qb.orderBy(
        `CASE
          WHEN ${normalizedName} = :medicationSearchExact OR ${normalizedGenericName} = :medicationSearchExact THEN 0
          WHEN ${normalizedName} = :medicationSearchFirstToken OR ${normalizedGenericName} = :medicationSearchFirstToken THEN 1
          WHEN ${normalizedName} LIKE :medicationSearchPrefix ESCAPE '\\' OR ${normalizedGenericName} LIKE :medicationSearchPrefix ESCAPE '\\' THEN 2
          WHEN ${normalizedName} LIKE :medicationSearchFirstTokenPrefix ESCAPE '\\' OR ${normalizedGenericName} LIKE :medicationSearchFirstTokenPrefix ESCAPE '\\' THEN 3
          WHEN ${normalizedBrandName} LIKE :medicationSearchPrefix ESCAPE '\\' OR ${normalizedManufacturer} LIKE :medicationSearchPrefix ESCAPE '\\' OR ${normalizedBrandName} LIKE :medicationSearchFirstTokenPrefix ESCAPE '\\' OR ${normalizedManufacturer} LIKE :medicationSearchFirstTokenPrefix ESCAPE '\\' THEN 4
          WHEN ${normalizedName} LIKE :medicationSearchContains ESCAPE '\\' OR ${normalizedGenericName} LIKE :medicationSearchContains ESCAPE '\\' OR ${normalizedName} LIKE :medicationSearchFirstTokenContains ESCAPE '\\' OR ${normalizedGenericName} LIKE :medicationSearchFirstTokenContains ESCAPE '\\' THEN 5
          ELSE 6
        END`,
        'ASC',
      )
        .addOrderBy('m.name', 'ASC')
        .addOrderBy('m.generic_name', 'ASC', 'NULLS LAST')
        .addOrderBy('m.strength', 'ASC', 'NULLS LAST')
        .addOrderBy('m.dosage_form', 'ASC', 'NULLS LAST')
        .addOrderBy('m.medication_id', 'ASC');
    } else {
      qb.orderBy(`m.${safeOrderBy}`, safeOrderDir);
      if (safeOrderBy !== 'name') {
        qb.addOrderBy('m.name', 'ASC');
      }
      if (safeOrderBy !== 'strength') {
        qb.addOrderBy('m.strength', 'ASC', 'NULLS LAST');
      }
      if (safeOrderBy !== 'dosage_form') {
        qb.addOrderBy('m.dosage_form', 'ASC', 'NULLS LAST');
      }
      qb.addOrderBy('m.medication_id', 'ASC');
    }

    qb.skip(offset).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return { items, total, limit, offset };
  }

  async createMedication(dto: CreateMedicationDto) {
    await this.ensureMedicationIsNotDuplicate(dto);

    const entity = this.medicationRepo.create({
      ...dto,
      warnings: dto.warnings ?? [],
    });

    return this.medicationRepo.save(entity);
  }

  async getMedicationById(id: string) {
    return this.getMedicationOrFail(id);
  }

  async updateMedication(id: string, dto: UpdateMedicationDto) {
    const med = await this.getMedicationOrFail(id);

    await this.ensureMedicationIsNotDuplicate(
      {
        name: dto.name ?? med.name,
        brand_name: dto.brand_name ?? med.brand_name ?? undefined,
        dosage_form: dto.dosage_form ?? med.dosage_form ?? undefined,
        strength: dto.strength ?? med.strength ?? undefined,
      },
      id,
    );

    Object.assign(med, dto);

    return this.medicationRepo.save(med);
  }

  async deleteMedication(id: string) {
    await this.getMedicationOrFail(id);

    // "Is this catalog entry used by ANY patient?" is a cross-patient question
    // by nature, so it runs in the named maintenance context rather than under
    // one patient's identity. Row-level security allows reads in that context
    // and still forbids writes.
    const used = await this.rls.withService('catalog-maintenance', (manager) =>
      manager.getRepository(PatientMedication).exist({
        where: { medication_id: id },
      }),
    );

    if (used) {
      throw new BadRequestException(
        'Medication is used by patients and cannot be deleted',
      );
    }

    await this.medicationRepo.delete({ medication_id: id });

    return { deleted: true };
  }

  private async ensureMedicationIsNotDuplicate(
    dto: Pick<
      CreateMedicationDto,
      'name' | 'brand_name' | 'dosage_form' | 'strength'
    >,
    excludeMedicationId?: string,
  ) {
    const qb = this.medicationRepo
      .createQueryBuilder('m')
      .where('LOWER(m.name) = LOWER(:name)', { name: dto.name })
      .andWhere(
        `COALESCE(LOWER(m.brand_name), '') = COALESCE(LOWER(:brandName), '')`,
        { brandName: dto.brand_name ?? '' },
      )
      .andWhere(
        `COALESCE(LOWER(m.dosage_form), '') = COALESCE(LOWER(:dosageForm), '')`,
        { dosageForm: dto.dosage_form ?? '' },
      )
      .andWhere(
        `COALESCE(LOWER(m.strength), '') = COALESCE(LOWER(:strength), '')`,
        { strength: dto.strength ?? '' },
      );

    if (excludeMedicationId) {
      qb.andWhere('m.medication_id != :excludeMedicationId', {
        excludeMedicationId,
      });
    }

    const exists = await qb.getExists();

    if (exists) {
      throw new ConflictException(
        'Medication with same name, brand, dosage form and strength already exists',
      );
    }
  }
}
