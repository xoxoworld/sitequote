import {
  Body,
  Controller,
  HttpCode,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public, TokenService } from '@nestjs/authentication';
import { SkipThrottle, Throttle, hours, minutes } from '@nestjs/throttler';
import type { Env } from '../config/env.js';
import { RefreshTokenDto, SignInDto, SignUpDto } from './auth.dto.js';
import { AuthService } from './auth.service.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
    private readonly tokens: TokenService,
  ) {}

  /** Creates a company and its owner. 404 when sign-up is turned off. */
  @SkipThrottle({ account: true })
  @Throttle({ default: { limit: 10, ttl: hours(1) } })
  @Post('sign-up')
  signUp(@Body() body: SignUpDto) {
    if (!this.config.get('SIGNUP_ENABLED', { infer: true }))
      throw new NotFoundException();
    return this.auth.signUp(body);
  }

  @Throttle({
    default: { limit: 30, ttl: minutes(15) },
    account: { limit: 5, ttl: minutes(15) },
  })
  @Post('token')
  @HttpCode(200)
  token(@Body() body: SignInDto) {
    return this.auth.signIn(body);
  }

  /** A new token pair. An unknown, expired or reused refresh token is 401; reuse also revokes its family. */
  @Post('token/refresh')
  @HttpCode(200)
  refresh(@Body() body: RefreshTokenDto) {
    return this.tokens.refresh(body.refreshToken);
  }

  /** Signs this device out. Unknown tokens get the same answer (RFC 7009). */
  @Post('token/revoke')
  @HttpCode(204)
  async revoke(@Body() body: RefreshTokenDto): Promise<void> {
    await this.tokens.revoke(body.refreshToken);
  }
}
