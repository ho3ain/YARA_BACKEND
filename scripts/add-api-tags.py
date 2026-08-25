#!/usr/bin/env python3
"""
Phase 4D — Add @ApiTags decorators to all controllers.

This script reads each controller file and adds the appropriate
@ApiTags('module-name') decorator right above @Controller().

The mapping is:
  - auth/*            -> 'auth'
  - userProfile/*     -> 'userProfile'
  - medication/*      -> 'medication'
  - medication-adherence/* -> 'medication-adherence'
  - measurement/*     -> 'measurement'
  - activities/*      -> 'activity'
  - symptom/*         -> 'symptom'
  - routine/*         -> 'routine'
  - reminder-core/admin* -> 'reminder-core-admin'
  - reminder-core/*   -> 'reminder-core'
  - notification/admin* -> 'notification-admin'
  - notification/*    -> 'notification'
  - pharmacy/*        -> 'pharmacy'
  - prescription/*    -> 'prescription'
  - communication/*   -> 'communication'
"""

import os
import re
from pathlib import Path

MODULE_TO_TAG = {
    'auth': 'auth',
    'userProfile': 'userProfile',
    'medication': 'medication',
    'medication-adherence': 'medication-adherence',
    'measurement': 'measurement',
    'activities': 'activity',
    'symptom': 'symptom',
    'routine': 'routine',
    'reminder-core': 'reminder-core',
    'notification': 'notification',
    'pharmacy': 'pharmacy',
    'prescription': 'prescription',
    'communication': 'communication',
}

CONTROLLERS_DIR = Path('src/modules')

def get_tag_for_controller(file_path: Path) -> str:
    """Map controller path to @ApiTags value."""
    rel = file_path.relative_to(CONTROLLERS_DIR)
    parts = rel.parts
    module = parts[0]
    if module == 'reminder-core' and 'admin' in str(file_path).lower():
        return 'reminder-core-admin'
    if module == 'notification' and 'admin' in str(file_path).lower():
        return 'notification-admin'
    return MODULE_TO_TAG.get(module, module)

def has_api_tags(content: str) -> bool:
    return '@ApiTags' in content

def add_api_tags(content: str, tag: str) -> str:
    """Add @ApiTags('tag') right above the first @Controller() decorator."""
    if has_api_tags(content):
        return content
    
    # Find the @Controller decorator
    pattern = re.compile(r'^(@Controller\([^)]*\))', re.MULTILINE)
    match = pattern.search(content)
    if not match:
        return content
    
    # Insert @ApiTags above
    insert_pos = match.start()
    api_tags_line = f"@ApiTags('{tag}')\n"
    return content[:insert_pos] + api_tags_line + content[insert_pos:]

def add_swagger_import(content: str) -> str:
    """Ensure @nestjs/swagger is imported."""
    if '@nestjs/swagger' in content:
        return content
    
    # Find first import line
    import_pattern = re.compile(r"^import \{[^}]*\} from '@nestjs/common';", re.MULTILINE)
    match = import_pattern.search(content)
    if not match:
        return content
    
    # Add the import after it
    end_pos = match.end()
    swagger_import = "\nimport { ApiTags } from '@nestjs/swagger';"
    return content[:end_pos] + swagger_import + content[end_pos:]

def process_file(file_path: Path):
    with open(file_path, 'r', encoding='utf-8') as f:
        content = f.read()
    
    tag = get_tag_for_controller(file_path)
    new_content = add_swagger_import(content)
    new_content = add_api_tags(new_content, tag)
    
    if new_content != content:
        with open(file_path, 'w', encoding='utf-8') as f:
            f.write(new_content)
        return True
    return False

# Find all controller files
controllers = list(CONTROLLERS_DIR.rglob('*.controller.ts'))
controllers = [c for c in controllers if '.spec.' not in str(c)]

modified = 0
for c in sorted(controllers):
    if process_file(c):
        modified += 1
        print(f"  + {c}")

print(f"\nModified {modified} of {len(controllers)} controllers")
