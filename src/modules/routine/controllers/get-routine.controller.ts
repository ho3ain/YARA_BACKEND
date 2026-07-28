import { Controller, Get, Param } from '@nestjs/common';
import { GetRoutineService } from '../services/get-routine.service';

@Controller('routines')
export class GetRoutineController {
  constructor(private service: GetRoutineService) {}

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.service.execute(id);
  }
}
