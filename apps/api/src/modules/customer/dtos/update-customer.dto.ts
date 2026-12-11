import {
  IsString,
  IsOptional,
  IsEmail,
  MaxLength,
  Matches,
} from 'class-validator';
import { CustomerResponseDto } from './customer-response.dto';

/**
 * DTO for updating a customer, on both routes (by id and by externalId).
 *
 * A missing field is left unchanged; `null` clears it (`@IsOptional` skips
 * validation for both). Document and externalId are not here, and the global
 * pipe rejects a body that sends them.
 */
export class UpdateCustomerDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string | null;

  @IsOptional()
  @IsEmail()
  email?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  street?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  number?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  complement?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  state?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^\d{5}-?\d{3}$/, {
    message: 'zipCode must be in format 00000-000 or 00000000',
  })
  zipCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  country?: string | null;
}

/**
 * Response DTO for update customer endpoint.
 */
export class UpdateCustomerResponseDto {
  customer: CustomerResponseDto;
}
