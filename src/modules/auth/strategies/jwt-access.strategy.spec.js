"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const jwt_access_strategy_1 = require("./jwt-access.strategy");
const user_role_enum_1 = require("../enums/user-role.enum");
describe('JwtAccessStrategy canonical request identity', () => {
    const strategy = Object.create(jwt_access_strategy_1.JwtAccessStrategy.prototype);
    it('maps JWT sub to both canonical actor identifiers', () => {
        expect(strategy.validate({ sub: 'user-1', role: 'PATIENT' })).toEqual({
            sub: 'user-1',
            user_id: 'user-1',
            role: user_role_enum_1.UserRole.PATIENT,
        });
    });
    it('rejects a token with an unsupported role', () => {
        expect(() => strategy.validate({ sub: 'user-1', role: 'unknown' })).toThrow(common_1.UnauthorizedException);
    });
});
