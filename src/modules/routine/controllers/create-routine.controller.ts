import { Body, Controller, Post } from '@nestjs/common';
import { CreateRoutineService } from '../services/create-routine.service';
import { CreateRoutineDto } from '../dto/create-routine.dto';

@Controller('routines')
export class CreateRoutineController {
  constructor(private service: CreateRoutineService) {}

  @Post()
  async create(@Body() dto: CreateRoutineDto) {
    const ownerUserId = 'context-user'; // از middleware

    return this.service.execute(ownerUserId, dto);
  }
}
