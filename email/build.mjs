// Compile le modèle MJML et génère les fichiers utilisés par le site et par la fonction d'envoi.
//   cd email && npm install && npm run build
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mjml2html from 'mjml';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (p) => readFileSync(join(here, p), 'utf8');

const { html, errors } = mjml2html(read('invitation.mjml'), { validationLevel: 'strict', keepComments: true, minify: false });
if (errors.length) {
  console.error(errors.map((e) => e.formattedMessage).join('\n'));
  process.exit(1);
}

const banner = '// Fichier généré par email/build.mjs à partir de email/invitation.mjml et email/render.js : ne pas modifier à la main.\n';
const template = `const TEMPLATE_HTML = ${JSON.stringify(html)};\n\n`;
const render = read('render.js');

mkdirSync(join(here, 'dist'), { recursive: true });
writeFileSync(join(here, 'dist', 'invitation.html'), html);

// Module du site (aperçu, copie enrichie)
writeFileSync(join(root, 'js', 'email-invitation.js'), banner + template + render);

// Fonction Supabase autonome (un seul fichier, à coller dans l'éditeur du tableau de bord si besoin)
const fnDir = join(root, 'supabase', 'functions', 'send-invitations');
mkdirSync(fnDir, { recursive: true });
writeFileSync(join(fnDir, 'index.ts'),
  `// @ts-nocheck\n${banner}// Source : email/send-invitations.src.js\n\n${template}${render.replace(/^export /gm, '')}\n${read('send-invitations.src.js')}`);

console.log(`OK : modèle compilé (${Math.round(html.length / 1024)} Ko)`);
