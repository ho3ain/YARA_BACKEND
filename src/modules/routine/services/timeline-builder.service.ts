import { Injectable } from '@nestjs/common';

@Injectable()
export class TimelineBuilderService {
  build(items: any[]): any[] {
    return items.sort((a, b) => {
      return a.scheduled_at.getTime() - b.scheduled_at.getTime();
    });
  }
}
