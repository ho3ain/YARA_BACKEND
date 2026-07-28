import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MinLength,
  Matches,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email: string;

  @IsNotEmpty({ message: 'شماره تماس الزامی است' })
  @IsString()
  phone_number: string;

  @IsNotEmpty({ message: 'پسورد الزامی است' })
  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل 8 کاراکتر باشد' })
  @Matches(/[A-Z]/, { message: 'رمز عبور باید حاوی یک حرف بزرگ باشد' })
  @Matches(/[a-z]/, { message: 'رمز عبور باید حاوی یک حرف کوچک باشد' })
  @Matches(/[0-9]/, { message: 'رمز عبور باید حاوی یک عدد باشد' })
  @Matches(/[\W_]/, { message: 'رمز عبور باید حاوی کاراکتر خاص باشد' })
  password: string;
}
