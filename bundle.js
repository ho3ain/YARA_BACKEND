const fs = require('fs');
const path = require('path');

// Target path or module passed as CLI argument
// Examples:
//   node bundle.js src/modules/medication
//   node bundle.js src/entities
//   node bundle.js medication
const inputArg = process.argv[2];

if (!inputArg) {
  console.log("\n❌ خطا: مسار یا نام ماژول را مشخص نکرده‌اید!");
  console.log("\n📌 مثال‌های استفاده:");
  console.log("   node bundle.js src/modules/medication");
  console.log("   node bundle.js src/entities/medication");
  console.log("   node bundle.js medication\n");
  process.exit(1);
}

// Normalize path separators for cross-platform compatibility
const normalizedInput = inputArg.replace(/\\/g, '/');

// Determine directories to scan
let targetDirs = [];

if (fs.existsSync(path.resolve(process.cwd(), normalizedInput))) {
  // Direct path exists (e.g. src/modules/medication or src/entities)
  targetDirs.push(path.resolve(process.cwd(), normalizedInput));
} else {
  // Try module name shortcuts in src/modules/ and src/entities/
  const shortName = normalizedInput.toLowerCase();
  targetDirs.push(path.resolve(process.cwd(), 'src', 'modules', shortName));
  targetDirs.push(path.resolve(process.cwd(), 'src', 'entities', shortName));
  targetDirs.push(path.resolve(process.cwd(), 'src', 'entities', shortName.replace(/s$/, '')));
  targetDirs.push(path.resolve(process.cwd(), 'src', 'entities', shortName.replace('-', '')));
}

// Generate a clean output filename in the root directory (alongside bundle.js)
let safeName = normalizedInput
  .replace(/^src\//, '')
  .replace(/[\/\\:]/g, '_')
  .replace(/[^a-zA-Z0-9_-]/g, '');

if (!safeName.endsWith('_bundle')) {
  safeName += '_bundle';
}

const outputFile = path.join(process.cwd(), `${safeName}.txt`);

let outputContent = `// ========================================================\n`;
outputContent += `// CODE BUNDLE FOR PATH: ${inputArg}\n`;
outputContent += `// Generated for AI Agent Analysis\n`;
outputContent += `// ========================================================\n\n`;

const processedFiles = new Set();
let filesCount = 0;

function scanDir(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  const items = fs.readdirSync(dirPath, { withFileTypes: true });

  for (const item of items) {
    const fullPath = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      scanDir(fullPath);
    } else if (item.isFile() && item.name.endsWith('.ts') && !item.name.endsWith('.spec.ts')) {
      const relativePath = path.relative(process.cwd(), fullPath).replace(/\\/g, '/');
      
      if (processedFiles.has(relativePath)) continue;
      processedFiles.add(relativePath);

      const fileCode = fs.readFileSync(fullPath, 'utf-8');
      
      outputContent += `// ========================================================\n`;
      outputContent += `// FILE: ${relativePath}\n`;
      outputContent += `// ========================================================\n\n`;
      outputContent += fileCode + `\n\n`;
      filesCount++;
    }
  }
}

let foundAny = false;
for (const dir of targetDirs) {
  if (fs.existsSync(dir)) {
    foundAny = true;
    scanDir(dir);
  }
}

if (!foundAny || filesCount === 0) {
  console.log(`\n❌ خطا: هیچ فایل .ts در مسیر '${inputArg}' پیدا نشد!`);
  console.log("لطفاً صحت مسیر وارد شده را بررسی کنید.\n");
  process.exit(1);
}

fs.writeFileSync(outputFile, outputContent, 'utf-8');

console.log(`\n✅ موفقیت‌آمیز بود! تعداد ${filesCount} فایل در فایل زیر ادغام شدند:`);
console.log(`👉 ${path.basename(outputFile)}`);
console.log(`📁 مسیر فایل ساخته شده: ${outputFile}\n`);
