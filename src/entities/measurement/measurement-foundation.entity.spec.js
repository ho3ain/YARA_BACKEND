"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const typeorm_1 = require("typeorm");
const measurement_plan_entity_1 = require("./measurement-plan.entity");
const measurement_record_component_entity_1 = require("./measurement-record-component.entity");
const measurement_record_entity_1 = require("./measurement-record.entity");
const measurement_recipient_entity_1 = require("./measurement-recipient.entity");
const metadata = (0, typeorm_1.getMetadataArgsStorage)();
describe('Measurement foundation entity contracts', () => {
    it('maps legacy Recipient to canonical Patient without replacing Patient', () => {
        const patient = metadata.relations.find((item) => item.target === measurement_recipient_entity_1.MeasurementRecipient && item.propertyName === 'patient');
        expect(patient?.options.onDelete).toBe('SET NULL');
    });
    it('relates Plan to Patient, Actor, Definition and selected Unit', () => {
        const properties = metadata.relations
            .filter((item) => item.target === measurement_plan_entity_1.MeasurementPlan)
            .map((item) => item.propertyName);
        expect(properties).toEqual(expect.arrayContaining([
            'patient',
            'created_by',
            'measurement_definition',
            'selected_unit',
        ]));
    });
    it('relates Record to Plan, Patient, Definition, Actor and Units', () => {
        const properties = metadata.relations
            .filter((item) => item.target === measurement_record_entity_1.MeasurementRecord)
            .map((item) => item.propertyName);
        expect(properties).toEqual(expect.arrayContaining([
            'measurement_plan',
            'patient',
            'measurement_definition',
            'recorded_by',
            'entered_unit',
            'normalized_unit',
        ]));
    });
    it('prevents orphan Components and duplicate component keys', () => {
        const relation = metadata.relations.find((item) => item.target === measurement_record_component_entity_1.MeasurementRecordComponent &&
            item.propertyName === 'record');
        const index = metadata.indices.find((item) => item.target === measurement_record_component_entity_1.MeasurementRecordComponent &&
            item.name === 'UQ_measurement_record_component_key');
        expect(relation?.options.onDelete).toBe('CASCADE');
        expect(index?.unique).toBe(true);
    });
    it('keeps raw value and requires normalized value after conversion', () => {
        const normalized = metadata.columns.find((item) => item.target === measurement_record_component_entity_1.MeasurementRecordComponent &&
            item.propertyName === 'normalized_value');
        expect(normalized?.options.nullable).not.toBe(true);
    });
});
