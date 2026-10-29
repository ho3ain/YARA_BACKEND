import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

/**
 * Limits a string by Unicode code points rather than UTF-16 code units.
 *
 * `Array.from` uses the string iterator, so an astral-plane character counts
 * once and a surrogate pair is never split. This matches the JSON Schema /
 * OpenAPI meaning of `maxLength` and the mobile client's counter.
 */
export function MaxUnicodeCodePoints(
  max: number,
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'MaxUnicodeCodePoints',
      target: object.constructor,
      propertyName,
      constraints: [max],
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          return (
            typeof value === 'string' &&
            Array.from(value).length <= Number(args.constraints[0])
          );
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must contain at most ${args.constraints[0]} Unicode characters`;
        },
      },
    });
  };
}
