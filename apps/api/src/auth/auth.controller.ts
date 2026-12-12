import { Body, Controller, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '@nestjs/authentication';
import type { Env } from '../config/env.js';
import { SignInDto, SignUpDto } from './auth.dto.js';
import { AuthService } from './auth.service.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Creates a company and its owner. 404 when sign-up is turned off. */
  @Post('sign-up')
  signUp(@Body() body: SignUpDto) {
    if (!this.config.get('SIGNUP_ENABLED', { infer: true })) throw new NotFoundException();
    return this.auth.signUp(body);
  }

  @Post('token')
  @HttpCode(200)
  token(@Body() body: SignInDto) {
    return this.auth.signIn(body);
  }
}
