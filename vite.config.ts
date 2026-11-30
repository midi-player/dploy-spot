import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';
import nodemailer from 'nodemailer';

// Local proxy for ElevenLabs text-to-speech: keeps the API key server-side.
// POST /api/tts { text, era } -> audio/mpeg (voice only; music mixing happens client-side)
function elevenLabsProxy(env: Record<string, string>): Plugin {
  return {
    name: 'elevenlabs-proxy',
    configureServer(server) {
      // POST /api/send-email { to, audio (base64 mp3), text, product, era } -> sends the spot by mail via Resend
      server.middlewares.use('/api/send-email', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            const { to, audio, text, product, era } = JSON.parse(body) as { to?: string; audio?: string; text?: string; product?: string; era?: string };
            if (!to || !/^\S+@\S+\.\S+$/.test(to) || !audio) {
              res.statusCode = 400;
              res.end('Adresse e-mail ou audio manquant');
              return;
            }
            const escape = (value = '') => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
            const from = env.MAIL_FROM || 'Dploy <hello@dploy.audio>';
            const bcc = env.MAIL_BCC || 'hello@dploy.audio';
            const subject = 'Dploy! Votre spot audio suite à votre visite sur notre stand';
            const slug = (v = '') => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
            const fileName = `${['dploy', slug(product), slug(era)].filter(Boolean).map((part) => part.toLowerCase()).join('-')}.mp3`;
            const productEn: Record<string, string> = { 'Bananes': 'Bananas', 'Chips': 'Chips', 'Glaces': 'Ice cream', 'Tomates': 'Tomatoes', 'Sardines': 'Sardines', 'Maillots de foot': 'Football jerseys', "Calendriers de l'avent": 'Advent calendars', 'Sapins de Noël': 'Christmas trees', 'Savon': 'Soap', 'Douche Litchi': 'Lychee shower gel', 'Gigoteuse bébé': 'Baby sleeping bag' };
            const eraEn: Record<string, string> = { 'Moyen Âge': 'Middle Ages', 'Années 50': '1950s', 'Années 80': '1980s', 'Années 2020': '2020s', 'Futur': 'Future', 'Noël': 'Christmas' };
            const field = (label: string, value: string) => `<p style="margin:12px 0 0"><strong>${label}</strong><br />${escape(value)}</p>`;
            const quote = (label: string, value: string, open: string, close: string) => `<p style="margin:12px 0 0"><strong>${label}</strong><br /><em>${open}${escape(value)}${close}</em></p>`;
            const html = `<div style="font-family:Arial,sans-serif;color:#1d1d1f;line-height:1.5;font-size:15px">
<p>Bonjour,</p>
<p>Encore merci pour votre visite sur notre stand au TFR. Nous espérons que nos équipes ont su vous convaincre de travailler avec nous !</p>
<p>Voici donc votre spot audio créé avec le Dploy Audio Lab. Il est en pièce jointe au format mp3.</p>
${field('Le produit :', product ?? '')}${field('L’époque :', era ?? '')}${quote('Le texte :', text ?? '', '«&nbsp;', '&nbsp;»')}
<p style="margin-top:22px">Encore merci pour votre visite !<br />Discutons quand vous le souhaitez !</p>
<p>L'équipe Dploy</p>
<p style="margin:22px 0"><img src="cid:dploy-logo" alt="Dploy" width="96" style="display:block;border:0" /></p>
<hr style="border:0;border-top:1px solid #e5e0d8;margin:26px 0" />
<p>Hello,</p>
<p>Thank you again for visiting our stand at TFR. We hope our team managed to convince you to work with us!</p>
<p>Here is your audio spot, created with the Dploy Audio Lab. You'll find it attached as an MP3 file.</p>
${field('The product:', productEn[product ?? ''] ?? product ?? '')}${field('The era:', eraEn[era ?? ''] ?? era ?? '')}${quote('The script:', text ?? '', '“', '”')}
<p style="margin-top:22px">Thanks again for stopping by!<br />Let's talk whenever suits you!</p>
<p>The Dploy Team</p>
<p style="margin:22px 0 0"><img src="cid:dploy-logo" alt="Dploy" width="96" style="display:block;border:0" /></p>
</div>`;
            const logo = readFileSync(fileURLToPath(new URL('./src/assets/dploy-brand-icon-orange.png', import.meta.url)));

            if (env.SMTP_PASS) {
              // Gmail / Google Workspace SMTP (mot de passe d'application) : aucun changement DNS nécessaire
              const transport = nodemailer.createTransport({ host: env.SMTP_HOST || 'smtp.gmail.com', port: 465, secure: true, auth: { user: env.SMTP_USER || 'hello@dploy.audio', pass: env.SMTP_PASS.replace(/\s+/g, '') } });
              await transport.sendMail({
                from, to, bcc, subject, html,
                attachments: [
                  { filename: fileName, content: Buffer.from(audio, 'base64'), contentType: 'audio/mpeg' },
                  { filename: 'dploy-logo.png', content: logo, cid: 'dploy-logo', contentType: 'image/png' },
                ],
              });
            } else if (env.RESEND_API_KEY) {
              const upstream = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  from, to: [to], bcc: [bcc], subject, html,
                  attachments: [
                    { filename: fileName, content: audio },
                    { filename: 'dploy-logo.png', content: logo.toString('base64'), content_id: 'dploy-logo', content_type: 'image/png' },
                  ],
                }),
              });
              if (!upstream.ok) {
                res.statusCode = upstream.status;
                res.end(await upstream.text());
                return;
              }
            } else {
              res.statusCode = 500;
              res.end('Aucun service mail configuré (SMTP_PASS ou RESEND_API_KEY manquant dans le .env)');
              return;
            }
            res.end('ok');
          } catch (error) {
            res.statusCode = 500;
            res.end(String(error));
          }
        });
      });

      server.middlewares.use('/api/tts', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            const { text, era } = JSON.parse(body) as { text?: string; era?: string };
            const apiKey = env.ELEVENLABS_API_KEY;
            const voiceKeyByEra: Record<string, string> = {
              '1500': 'ELEVENLABS_VOICE_1500',
              '1950': 'ELEVENLABS_VOICE_1950',
              '1980': 'ELEVENLABS_VOICE_1980',
              '2020': 'ELEVENLABS_VOICE_2020',
              '2500': 'ELEVENLABS_VOICE_2500',
            };
            const voiceId = era === 'Noël' ? env.ELEVENLABS_Pere_Noel : env[voiceKeyByEra[era] ?? ''];
            if (!apiKey || !voiceId || !text?.trim()) {
              res.statusCode = 400;
              res.end('Missing ELEVENLABS_API_KEY, voice id or text');
              return;
            }
            const upstream = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
              method: 'POST',
              headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
              body: JSON.stringify({
                text: text.slice(0, 300),
                model_id: env.ELEVENLABS_MODEL || 'eleven_multilingual_v2',
                voice_settings: { stability: 0.35, similarity_boost: 0.75, style: 0.45, use_speaker_boost: true },
              }),
            });
            if (!upstream.ok) {
              res.statusCode = upstream.status;
              res.end(await upstream.text());
              return;
            }
            const audio = Buffer.from(await upstream.arrayBuffer());
            res.setHeader('Content-Type', 'audio/mpeg');
            res.end(audio);
          } catch (error) {
            res.statusCode = 500;
            res.end(String(error));
          }
        });
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), elevenLabsProxy(env)],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    optimizeDeps: {
      exclude: ['lucide-react'],
    },
  };
});
