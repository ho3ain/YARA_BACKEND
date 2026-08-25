"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const medicationRefillPolicy_service_1 = require("./medicationRefillPolicy.service");
describe('MedicationRefillPolicyService', () => {
    let service;
    beforeEach(() => {
        service = new medicationRefillPolicy_service_1.MedicationRefillPolicyService();
    });
    describe('shouldTriggerRefill', () => {
        it('should return false when input is null', () => {
            expect(service.shouldTriggerRefill(null)).toBe(false);
        });
        it('should return false when input is undefined', () => {
            expect(service.shouldTriggerRefill(undefined)).toBe(false);
        });
        it('should return false when remaining quantity is null', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: null,
                low_stock_threshold: 5,
            })).toBe(false);
        });
        it('should return false when threshold is null', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: 3,
                low_stock_threshold: null,
            })).toBe(false);
        });
        it('should return false when remaining quantity is negative', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: -1,
                low_stock_threshold: 5,
            })).toBe(false);
        });
        it('should return false when threshold is negative', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: 3,
                low_stock_threshold: -5,
            })).toBe(false);
        });
        it('should return true when remaining quantity is less than threshold', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: 3,
                low_stock_threshold: 5,
            })).toBe(true);
        });
        it('should return true when remaining quantity is equal to threshold', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: 5,
                low_stock_threshold: 5,
            })).toBe(true);
        });
        it('should return false when remaining quantity is greater than threshold', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: 10,
                low_stock_threshold: 5,
            })).toBe(false);
        });
        it('should return false when refill is already in progress', () => {
            expect(service.shouldTriggerRefill({
                remaining_quantity: 3,
                low_stock_threshold: 5,
                refill_in_progress: true,
            })).toBe(false);
        });
    });
});
