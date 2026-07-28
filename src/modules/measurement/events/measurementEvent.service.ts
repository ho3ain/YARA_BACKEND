import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class MeasurementEventService {
  constructor(private emitter: EventEmitter2) {}

  emitMeasurementRecorded(payload: any) {
    this.emitter.emit('measurement.recorded', payload);
  }

  emitAbnormalMeasurement(payload: any) {
    this.emitter.emit('measurement.abnormal', payload);
  }
}
