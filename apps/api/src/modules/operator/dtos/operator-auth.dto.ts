import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

/**
 * Request body for operator login.
 *
 * Validated like any other body, so a malformed one is a 400 and never
 * reaches the repository as `undefined`.
 */
export class OperatorLoginRequestDto {
  @IsEmail({}, { message: 'Invalid email format' })
  email!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}

/**
 * Operator as returned by login and by /operator/me.
 *
 * There is no password hash and no store here: an operator session is not
 * scoped to a store.
 */
export class OperatorDto {
  id!: string;
  name!: string;
  email!: string;
}

export class OperatorLoginResponseDto {
  expiresIn!: number;
  operator!: OperatorDto;
}

export class OperatorRefreshResponseDto {
  expiresIn!: number;
}
