import { Controller, Post, Param, Body } from '@nestjs/common';
import { CreateItemDto } from '../dto/create-item.dto';
import { CreateItemService } from '../services/create-item.service';

@Controller('blocks/:blockId/items')
export class CreateItemController {
  constructor(private service: CreateItemService) {}

  @Post()
  async create(@Param('blockId') blockId: string, @Body() dto: CreateItemDto) {
    return this.service.execute(blockId, dto);
  }
}
