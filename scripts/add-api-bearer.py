#!/usr/bin/env python3
"""
Phase 4D — Add @ApiBearerAuth() to all protected endpoints.

A protected endpoint is one that uses JwtAccessGuard (or has
@UseGuards(JwtAccessGuard, ...)).

For each protected endpoint, add @ApiBearerAuth('bearer') right
above the HTTP method decorator (@Get, @Post, etc).
"""

import re
from pathlib import Path

CONTROLLERS_DIR = Path('src/modules')

# Decorators that indicate an endpoint
HTTP_METHODS = ['@Get', '@Post', '@Patch', '@Put', '@Delete']

# Common guard patterns that indicate protected endpoint
GUARD_PATTERNS = [
    '@UseGuards(JwtAccessGuard',
    '@UseGuards(JwtAccessGuard,',
    '@UseGuards(JwtRefreshGuard',  # refresh uses bearer-like auth
]

def has_bearer_auth_above(content: str, pos: int) -> bool:
    """Check if @ApiBearerAuth exists in the lines above pos."""
    # Look back 200 chars
    preceding = content[max(0, pos-200):pos]
    return '@ApiBearerAuth' in preceding

def add_bearer_to_endpoints(content: str) -> str:
    """For each @Get/@Post/etc that is protected, add @ApiBearerAuth above it."""
    lines = content.split('\n')
    new_lines = []
    modified = False
    
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        
        # Check if this is an HTTP method decorator
        is_http_method = any(stripped.startswith(m) for m in HTTP_METHODS)
        
        if is_http_method:
            # Look backward for @UseGuards (within the same handler)
            # Search previous 20 lines
            handler_start = max(0, i - 20)
            handler_context = '\n'.join(lines[handler_start:i+1])
            
            is_protected = any(
                pattern in handler_context for pattern in GUARD_PATTERNS
            )
            
            if is_protected and not has_bearer_auth_above(content, sum(len(l)+1 for l in lines[:i])):
                # Add @ApiBearerAuth line above
                indent = len(line) - len(line.lstrip())
                new_lines.append(' ' * indent + "@ApiBearerAuth('bearer')")
                modified = True
        
        new_lines.append(line)
        i += 1
    
    return '\n'.join(new_lines) if modified else content

def add_swagger_import_if_needed(content: str) -> str:
    """Ensure ApiBearerAuth is in the swagger import."""
    if 'ApiBearerAuth' in content:
        return content
    
    # Update existing import
    if "@nestjs/swagger" in content:
        # Find the import and add ApiBearerAuth
        pattern = re.compile(r"import \{([^}]*)\} from '@nestjs/swagger';")
        match = pattern.search(content)
        if match:
            existing = match.group(1).strip()
            if 'ApiTags' in existing:
                new_imports = existing.rstrip(',\n ') + ', ApiBearerAuth'
            else:
                new_imports = 'ApiBearerAuth, ' + existing
            return content.replace(match.group(0), f"import {{{new_imports}}} from '@nestjs/swagger';")
    
    # Add new import
    import_pattern = re.compile(r"^import \{[^}]*\} from '@nestjs/common';", re.MULTILINE)
    match = import_pattern.search(content)
    if match:
        end_pos = match.end()
        return content[:end_pos] + "\nimport { ApiBearerAuth } from '@nestjs/swagger';" + content[end_pos:]
    return content

# Find all controller files
controllers = list(CONTROLLERS_DIR.rglob('*.controller.ts'))
controllers = [c for c in controllers if '.spec.' not in str(c)]

total_modified = 0
for c in sorted(controllers):
    with open(c, 'r', encoding='utf-8') as f:
        content = f.read()
    
    new_content = add_swagger_import_if_needed(content)
    new_content = add_bearer_to_endpoints(new_content)
    
    if new_content != content:
        with open(c, 'w', encoding='utf-8') as f:
            f.write(new_content)
        total_modified += 1
        print(f"  + {c}")

print(f"\nModified {total_modified} of {len(controllers)} controllers")
