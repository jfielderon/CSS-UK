const fs=require('fs');
fs.rmSync('dist',{recursive:true,force:true});
fs.mkdirSync('dist/public',{recursive:true});
for(const f of fs.readdirSync('.')){
  if(/\.(html|css|js)$/.test(f)&&f!=='build.js') fs.copyFileSync(f,'dist/'+f);
}
// Explicitly publish only the versioned public legal assets.
for (const f of ['CSS-Terms-of-Business-v1.0.pdf', 'terms-of-business-v1.0.md']) {
  fs.copyFileSync(f, 'dist/' + f);
}
fs.cpSync('public','dist/public',{recursive:true});
const logoB64=[1,2,3,4,5].map(n=>fs.readFileSync(`public/logo.part${n}`,'utf8').trim()).join('');
fs.writeFileSync('dist/public/css-logo.png',Buffer.from(logoB64,'base64'));

if (process.env.CSS_INTAKE_ENABLED === 'true') {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  if (!siteKey || !/^[A-Za-z0-9_-]+$/.test(siteKey)) {
    throw new Error('CSS intake requires its public Turnstile site key.');
  }
  if (!fs.existsSync('dist/privacy.html')) {
    throw new Error('Publish the CSS intake privacy notice before enabling submissions.');
  }
  const template = fs.readFileSync('templates/intake-form.html', 'utf8');
  const form = template.replace('%%CSS_TURNSTILE_SITE_KEY%%', siteKey);
  const uploadPage = fs.readFileSync('dist/upload.html', 'utf8');
  const page = uploadPage.replace(/<!-- intake-start -->[\s\S]*?<!-- intake-end -->/,
    '<div class="upload-card">' + form + '</div>')
    .replace('Online submission is not currently available. Contact CSS to arrange a secure transfer.',
      'Your documents go to the CSS team for review. Keep your submission reference.');
  fs.writeFileSync('dist/upload.html', page);
}
