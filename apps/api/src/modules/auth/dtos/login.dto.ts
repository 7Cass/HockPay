import { IsEmail, IsNotEmpty, IsString, IsOptional } from 'class-validator';

/**
 * Login Request DTO
 *
 * The password is only required to be a non-empty string: the length policy
 * belongs to registration, and repeating it here would turn a wrong password
 * into a 400 that discloses the policy instead of the usual 401.
 */
export class LoginRequestDto {
  @IsEmail({}, { message: 'Invalid email format' })
  email: string;

  @IsString()
  @IsNotEmpty()
  password: string;
}

/**
 * Login Response DTO
 *
 * The tokens go only in the httpOnly cookies, never in the body.
 */
export class LoginResponseDto {
  expiresIn: number;

  merchant: {
    id: string;
    name: string;
    email: string;
    document: string;
    formattedDocument: string;
    documentType: 'CPF' | 'CNPJ';
  };
}

/**
 * Refresh Token Request DTO
 */
export class RefreshTokenRequestDto {
  @IsString()
  @IsOptional()
  refreshToken?: string;
}

/**
 * Refresh Token Response DTO
 *
 * The rotated pair goes only in the httpOnly cookies.
 */
export class RefreshTokenResponseDto {
  expiresIn: number;

  /** The environment of the new session; a refresh may demote LIVE to TEST. */
  environment: 'TEST' | 'LIVE';
}

/**
 * Switch Store Response DTO
 *
 * The reissued pair goes only in the httpOnly cookies.
 */
export class SwitchStoreResponseDto {
  expiresIn: number;

  store: {
    id: string;
    name: string;
    slug: string;
  };
}

/**
 * Logout Request DTO
 */
export class LogoutRequestDto {
  @IsString()
  @IsOptional()
  refreshToken?: string;
}
