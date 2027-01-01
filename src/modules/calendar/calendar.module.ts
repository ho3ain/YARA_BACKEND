import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MedicationInventory } from '../../entities/medication/medication-inventory.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { ReminderOccurrence } from '../../entities/reminder/reminder-occurrence.entity';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { CalendarController } from './controllers/calendar.controller';
import { CalendarMonthService } from './services/calendarMonth.service';

/**
 * Calendar month read (`GET /calendar/month`) — contract `API-002`
 * (TASK-BE-003). Additive module; it only reads existing tables
 * (reminder_occurrences, patient_medications, medication_inventory,
 * booking.bookings + care_matching.provider_availability_slots) and never
 * writes.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ReminderOccurrence,
      PatientMedication,
      MedicationInventory,
    ]),
    UserProfileModule,
  ],
  controllers: [CalendarController],
  providers: [CalendarMonthService],
  exports: [CalendarMonthService],
})
export class CalendarModule {}
