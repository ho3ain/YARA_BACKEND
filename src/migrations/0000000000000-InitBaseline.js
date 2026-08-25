"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InitBaseline0000000000000 = void 0;
class InitBaseline0000000000000 {
    constructor() {
        this.name = 'InitBaseline0000000000000';
    }
    async up(queryRunner) {
        // No-op: baseline schema was created by `synchronize: true`
        // during Epic 1-11 development. This row exists only to mark
        // the migrations table as initialised.
    }
    async down(queryRunner) {
        // No-op: reverts do not apply (dropping the migrations table
        // would erase the audit trail of all applied migrations).
    }
}
exports.InitBaseline0000000000000 = InitBaseline0000000000000;
