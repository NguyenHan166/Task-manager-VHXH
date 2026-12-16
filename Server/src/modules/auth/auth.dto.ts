import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { MaxBcryptPasswordBytes } from '../../common/validation/password-byte-limit.validator';
import {
  loginPhone,
  normalizeContactPhone,
  normalizeLogin,
} from '../../common/auth/login-identifier';

export class LoginDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? normalizeLogin(value) : value,
  )
  @ValidateIf(
    (input: LoginDto) => input.email !== 'admin' && !loginPhone(input.email),
  )
  @IsEmail({}, { message: 'Vui lòng nhập email hoặc số điện thoại hợp lệ.' })
  @IsString()
  @MinLength(1)
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  @MaxBcryptPasswordBytes()
  password!: string;
}

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const normalizeOptionalNullableText = ({
  value,
}: {
  value: unknown;
}): unknown => {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const AVATAR_URL_PATTERN =
  /^(https?:\/\/\S+|data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+)$/i;

export class OwnProfileDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  displayName?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  jobTitle?: string;

  @IsOptional()
  @Transform(normalizeOptionalNullableText)
  @IsString()
  @MaxLength(120)
  department?: string | null;

  @IsOptional()
  @Transform(normalizeContactPhone)
  @IsString()
  @MaxLength(40)
  phoneNumber?: string | null;

  @IsOptional()
  @Transform(normalizeOptionalNullableText)
  @IsString()
  @MaxLength(131072)
  @Matches(AVATAR_URL_PATTERN, {
    message:
      'Ảnh đại diện phải là URL http(s) hợp lệ hoặc ảnh PNG/JPG/WebP/GIF',
  })
  avatarUrl?: string | null;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  @MaxBcryptPasswordBytes()
  currentPassword!: string;

  @IsString()
  @MinLength(8, { message: 'Mật khẩu phải có ít nhất 8 ký tự' })
  @Matches(/[0-9]/, { message: 'Mật khẩu phải có ít nhất một chữ số' })
  @MaxLength(128)
  @MaxBcryptPasswordBytes()
  newPassword!: string;
}

export class PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 10;
}
