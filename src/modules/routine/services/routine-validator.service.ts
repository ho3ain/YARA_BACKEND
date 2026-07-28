import { Injectable, BadRequestException } from '@nestjs/common';
import { Routine } from '../../../entities/routine/routine.entity';
import { RoutineBlock } from '../../../entities/routine/routine-block.entity';

@Injectable()
export class RoutineValidatorService {
  validateBeforeActivation(routine: Routine | null) {
    if (!routine) {
      throw new BadRequestException('Routine not found');
    }

    if (!routine.blocks || routine.blocks.length === 0) {
      throw new BadRequestException('Routine must have at least one block');
    }

    for (const block of routine.blocks) {
      const items = (block as any).items;

      if (!items || items.length === 0) {
        throw new BadRequestException(
          `Block ${block.id} must contain at least one item`,
        );
      }
    }

    return true;
  }
}
