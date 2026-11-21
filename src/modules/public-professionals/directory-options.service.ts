import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, QueryFailedError, ILike } from 'typeorm';
import { DirectoryOption } from './directory-option.entity';
import {
  DirectoryOptionsQuery,
  DirectoryOptionsResponse,
} from './directory-options.dto';

@Injectable()
export class DirectoryOptionsService {
  constructor(
    @InjectRepository(DirectoryOption)
    private readonly options: Repository<DirectoryOption>,
  ) {}

  async list(query: DirectoryOptionsQuery): Promise<DirectoryOptionsResponse> {
    const { kind, page, limit, q } = query;
    try {
      const qClean = q?.trim();
      let whereClause: any = { kind, is_active: true };

      if (qClean) {
        whereClause = [
          { kind, is_active: true, label: ILike(`%${qClean}%`) },
          { kind, is_active: true, value: ILike(`%${qClean}%`) },
          { kind, is_active: true, option_key: ILike(`%${qClean}%`) },
        ];
      }

      const [rows, total] = await this.options.findAndCount({
        where: whereClause,
        select: { option_key: true, label: true, value: true },
        order: { sort_order: 'ASC', option_key: 'ASC' },
        skip: (page - 1) * limit,
        take: limit,
      });

      return {
        items: rows.map((row) => ({
          key: row.option_key,
          label: row.label,
          value: row.value,
        })),
        total,
        page,
        limit,
        hasMore: page * limit < total,
      };
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '42P01'
      )
        throw new ServiceUnavailableException(
          'فهرست گزینه‌ها هنوز آماده نشده است.',
        );
      throw error;
    }
  }
}
