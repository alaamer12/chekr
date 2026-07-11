import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir) {
  let results = [];
  const list = readdirSync(dir);
  list.forEach(file => {
    file = join(dir, file);
    const stat = statSync(file);
    if (stat && stat.isDirectory()) {
      results = results.concat(walk(file));
    } else {
      if (file.endsWith('.js')) {
        results.push(file);
      }
    }
  });
  return results;
}

const files = walk('packages/cli/__tests__');

files.forEach(file => {
  let content = readFileSync(file, 'utf8');
  if (content.includes('from "bun:test"') || content.includes('from "vitest"')) {
    console.log(`Checking ${file}...`);
    if (content.includes('from "bun:test"')) {
      content = content.replace(/import { (.*) } from "bun:test"/g, (match, p1) => {
        let imports = p1.split(',').map(i => i.trim());
        imports = imports.map(i => i === 'mock' ? 'vi' : i);
        imports = imports.map(i => i === 'spyOn' ? 'vi' : i);
        return `import { ${imports.join(', ')} } from "vitest"`;
      });
    }
    
    // Ensure 'vi' is imported if needed
    if (content.includes('mock.module') || content.includes('spyOn') || content.includes('vi.fn') || content.includes('vi.mock') || content.includes('vi.spyOn')) {
      content = content.replace(/import { (.*) } from "vitest"/g, (match, p1) => {
        let imports = p1.split(',').map(i => i.trim());
        if (!imports.includes('vi')) imports.push('vi');
        // Remove spyOn and mock from named imports if they exist
        imports = imports.filter(i => i !== 'spyOn' && i !== 'mock');
        // dedupe
        imports = [...new Set(imports)];
        return `import { ${imports.join(', ')} } from "vitest"`;
      });
    }

    content = content.replace(/(?<!vi\.)mock\.module\(/g, 'vi.mock(');
    content = content.replace(/(?<!vi\.)mock\(/g, 'vi.fn(');
    content = content.replace(/(?<!vi\.)spyOn\(/g, 'vi.spyOn(');
    content = content.replace(/vi\.vi\./g, 'vi.');
    writeFileSync(file, content);
  }
});
