import { PrismaClient } from '@prisma/client';
import readline from 'node:readline';
import { BootstrapError, bootstrapFirstSuperAdmin } from './bootstrap-super-admin.lib';

async function promptVisible(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      reject(new Error('Interactive hidden password prompt requires a TTY terminal.'));
      return;
    }

    stdout.write(question);
    stdin.resume();
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          // Ctrl+C
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          stdout.write('\n');
          reject(new Error('Bootstrap cancelled by user.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
          }
          continue;
        }
        value += ch;
      }
    };

    stdin.on('data', onData);
  });
}

async function readCredentials(): Promise<{ email: string; password: string }> {
  if (process.argv.slice(2).length > 0) {
    throw new Error(
      'Command-line arguments are disabled for bootstrap. Use the interactive prompt or BASYTA_BOOTSTRAP_ADMIN_EMAIL / BASYTA_BOOTSTRAP_ADMIN_PASSWORD environment variables.',
    );
  }

  const envEmail = process.env.BASYTA_BOOTSTRAP_ADMIN_EMAIL;
  const envPassword = process.env.BASYTA_BOOTSTRAP_ADMIN_PASSWORD;

  if (envEmail && envPassword) {
    return { email: envEmail, password: envPassword };
  }

  if (envEmail || envPassword) {
    throw new Error(
      'Both BASYTA_BOOTSTRAP_ADMIN_EMAIL and BASYTA_BOOTSTRAP_ADMIN_PASSWORD must be provided together.',
    );
  }

  const email = await promptVisible('SUPER_ADMIN Email: ');
  const password = await promptHidden('SUPER_ADMIN Password (min 8 chars, hidden): ');
  const confirm = await promptHidden('Confirm Password (hidden): ');
  if (password !== confirm) {
    throw new Error('Password confirmation does not match.');
  }

  return { email, password };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const credentials = await readCredentials();
    const result = await bootstrapFirstSuperAdmin(prisma, credentials);
    console.log(
      `[BASYTA Bootstrap] Created first ${result.roleCode} account: id=${result.userId} email=${result.email} status=${result.status} permissions=${result.permissionCount}`,
    );
  } catch (err) {
    if (err instanceof BootstrapError) {
      console.error(`[BASYTA Bootstrap] Refused (${err.code}): ${err.message}`);
    } else if (err instanceof Error) {
      console.error(`[BASYTA Bootstrap] Failed: ${err.message}`);
    } else {
      console.error('[BASYTA Bootstrap] Failed with an unknown error.');
    }
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
