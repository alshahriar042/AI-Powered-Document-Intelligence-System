import {
  Body, CanActivate, Controller, createParamDecorator, ExecutionContext, HttpCode, Injectable, Logger, OnModuleInit, Post,
  SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ApiProperty } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import { auth } from '../config';
import { PrismaService } from '../prisma.service';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${(await scrypt(pw, salt, 64)).toString('hex')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [algo, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const got = await scrypt(pw, Buffer.from(salt, 'hex'), 64);
  return timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

export interface AuthUser {
  sub: string;
  email: string;
  role: string;
}

const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as AuthUser);

/** Global guard: every route needs a valid bearer token unless marked @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private jwt: JwtService, private reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const [type, token] = (req.headers.authorization ?? '').split(' ');
    if (type !== 'Bearer' || !token) throw new UnauthorizedException();
    try {
      req.user = await this.jwt.verifyAsync<AuthUser>(token);
      return true;
    } catch {
      throw new UnauthorizedException();
    }
  }
}

class LoginDto {
  @ApiProperty() @IsEmail() email!: string;
  @ApiProperty() @IsString() @MinLength(1) password!: string;
}

@Injectable()
export class AuthService implements OnModuleInit {
  private log = new Logger(AuthService.name);

  constructor(private prisma: PrismaService, private jwt: JwtService) {}

  /** First start: create the admin from ADMIN_EMAIL / ADMIN_PASSWORD (no default password in code). */
  async onModuleInit() {
    // a guessable secret lets anyone forge tokens: refuse to start
    if (auth.jwtSecret.length < 32 || auth.jwtSecret.startsWith('change-me')) {
      throw new Error('JWT_SECRET must be a random string of at least 32 characters');
    }
    if ((await this.prisma.user.count()) > 0) return;
    if (!auth.adminEmail || !auth.adminPassword) {
      this.log.warn('No users and ADMIN_EMAIL/ADMIN_PASSWORD not set: nobody can log in');
      return;
    }
    await this.prisma.user.create({ data: { email: auth.adminEmail.toLowerCase(), passwordHash: await hashPassword(auth.adminPassword), role: 'admin' } });
    this.log.log(`created admin user ${auth.adminEmail}`);
  }

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user || !(await verifyPassword(password, user.passwordHash))) throw new UnauthorizedException('Invalid email or password');
    const payload: AuthUser = { sub: user.id, email: user.email, role: user.role };
    return { accessToken: await this.jwt.signAsync(payload), user: { email: user.email, role: user.role } };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) // slow down password guessing
  login(@Body() body: LoginDto) {
    return this.auth.login(body.email, body.password);
  }
}
