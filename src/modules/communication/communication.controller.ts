import { Controller } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';

@ApiTags('communication')
@Controller('communication')
export class CommunicationController {}
