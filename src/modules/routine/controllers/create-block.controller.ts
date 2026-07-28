import { Controller, Post, Param, Body } from '@nestjs/common';
import { CreateBlockDto } from '../dto/create-block.dto';
import { CreateBlockService } from '../services/create-block.service';

@Controller('routines/:routineId/blocks')
export class CreateBlockController {
  constructor(private service: CreateBlockService) {}

  @Post()
  async create(
    @Param('routineId') routineId: string,
    @Body() dto: CreateBlockDto,
  ) {
    return this.service.execute(routineId, dto);
  }
}
