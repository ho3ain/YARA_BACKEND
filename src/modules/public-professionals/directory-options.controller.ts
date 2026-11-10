import { Controller, Get, Header, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiTags,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import {
  DirectoryOptionsQuery,
  DirectoryOptionsResponse,
} from './directory-options.dto';
import { DirectoryOptionsService } from './directory-options.service';
/** Public, bounded reference vocabulary only, like the existing public directory. No write/import endpoint. */
@ApiTags('professional-directory')
@Controller('professionals/filter-options')
export class DirectoryOptionsController {
  constructor(private readonly service: DirectoryOptionsService) {}
  @ApiServiceUnavailableResponse({
    description:
      'Reference schema has not been applied; never fall back to invented choices.',
  })
  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOkResponse({ type: DirectoryOptionsResponse })
  list(@Query() query: DirectoryOptionsQuery) {
    return this.service.list(query);
  }
}
