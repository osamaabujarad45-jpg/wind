import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const root = new URL('../../', import.meta.url);

function unwrapExpression(expr) {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current)
    || ts.isAsExpression(current)
    || ts.isTypeAssertionExpression(current)
    || ts.isExpressionWithTypeArguments(current)
    || ts.isNonNullExpression(current)
    || (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

function isConstDeclarationList(list) {
  return (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
}

function bindingContainsName(name, target) {
  if (!name) return false;
  if (ts.isIdentifier(name)) return name.text === target;
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    return name.elements.some(el => ts.isBindingElement(el) && bindingContainsName(el.name, target));
  }
  return false;
}

function collectBindingNames(name, out) {
  if (!name) return;
  if (ts.isIdentifier(name)) {
    out.add(name.text);
  } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const el of name.elements) {
      if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
    }
  }
}

function hasModifier(node, kind) {
  return Boolean(node?.modifiers?.some(m => m.kind === kind));
}

function isExportedValueVariableDecl(varDecl) {
  const list = varDecl?.parent;
  const stmt = list?.parent;
  return Boolean(
    stmt
    && ts.isVariableStatement(stmt)
    && hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
    && !hasModifier(stmt, ts.SyntaxKind.DeclareKeyword),
  );
}

function statementBindsName(stmt, target, { blockScopedOnly = false } = {}) {
  if (hasModifier(stmt, ts.SyntaxKind.DeclareKeyword)) return false;
  if (ts.isVariableStatement(stmt)) {
    if (blockScopedOnly && (stmt.declarationList.flags & ts.NodeFlags.BlockScoped) === 0) return false;
    return stmt.declarationList.declarations.some(decl => bindingContainsName(decl.name, target));
  }
  if (ts.isFunctionDeclaration(stmt) && stmt.body && stmt.name?.text === target) {
    return true;
  }
  if (ts.isClassDeclaration(stmt) && stmt.name?.text === target) {
    return true;
  }
  return false;
}

function collectHoistedVarNames(rootNode, out) {
  const scan = node => {
    if (ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node)) return;
    if (ts.isVariableStatement(node) && hasModifier(node, ts.SyntaxKind.DeclareKeyword)) return;
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.BlockScoped) === 0) {
      for (const decl of node.declarations) collectBindingNames(decl.name, out);
    }
    ts.forEachChild(node, scan);
  };
  ts.forEachChild(rootNode, scan);
}

function hoistsVarName(blockNode, target) {
  let found = false;
  const scan = node => {
    if (found) return;
    if (ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node)) return;
    if (ts.isVariableStatement(node) && hasModifier(node, ts.SyntaxKind.DeclareKeyword)) return;
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.BlockScoped) === 0) {
      if (node.declarations.some(decl => bindingContainsName(decl.name, target))) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, scan);
  };
  ts.forEachChild(blockNode, scan);
  return found;
}

function isLiveVarReassignment(node, target) {
  if (!ts.isVariableDeclaration(node) || !bindingContainsName(node.name, target)) return false;
  const list = node.parent;
  if (!list || !ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== 0) return false;
  if (list.parent && ts.isVariableStatement(list.parent) && hasModifier(list.parent, ts.SyntaxKind.DeclareKeyword)) return false;
  return Boolean(node.initializer) || ts.isForInStatement(list.parent) || ts.isForOfStatement(list.parent);
}

function nodeShadowsName(node, target) {
  if (ts.isCatchClause(node) && node.variableDeclaration && bindingContainsName(node.variableDeclaration.name, target)) {
    return true;
  }
  if ((ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node))
    && node.initializer && ts.isVariableDeclarationList(node.initializer)
    && (node.initializer.flags & ts.NodeFlags.BlockScoped) !== 0) {
    if (node.initializer.declarations.some(decl => bindingContainsName(decl.name, target))) return true;
  }
  if (ts.isBlock(node) || ts.isModuleBlock(node)) {
    if (node.statements.some(stmt => statementBindsName(stmt, target, { blockScopedOnly: true }))) return true;
  }
  if (ts.isCaseBlock(node)) {
    if (node.clauses.some(clause => clause.statements.some(stmt => statementBindsName(stmt, target, { blockScopedOnly: true })))) return true;
  }
  return false;
}

function isLocallyShadowed(startNode, name) {
  let prev = startNode;
  for (let cur = startNode.parent; cur && !ts.isSourceFile(cur); prev = cur, cur = cur.parent) {
    if (ts.isFunctionLike(cur)) {
      if (prev === cur.name || cur.modifiers?.includes(prev)) continue;
      if (cur.parameters?.some(param => bindingContainsName(param.name, name))) return true;
      if (prev === cur.body && ts.isBlock(cur.body) && hoistsVarName(cur.body, name)) return true;
      if (ts.isFunctionExpression(cur) && cur.name?.text === name) return true;
      continue;
    }
    if (ts.isClassStaticBlockDeclaration(cur)) {
      if (hoistsVarName(cur.body, name)) return true;
      continue;
    }
    if (nodeShadowsName(cur, name)) return true;
  }
  return false;
}

function stringLiteralValue(expr) {
  const unwrapped = unwrapExpression(expr);
  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) return unwrapped.text;
  return null;
}

function isIdentifierValueRef(node, target) {
  if (!ts.isIdentifier(node) || node.text !== target) return false;
  const p = node.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return false;
  if (ts.isPropertyAssignment(p) && p.name === node) return false;
  if (ts.isMethodDeclaration(p) && p.name === node) return false;
  if (ts.isGetAccessorDeclaration(p) && p.name === node) return false;
  if (ts.isSetAccessorDeclaration(p) && p.name === node) return false;
  if (ts.isPropertyDeclaration(p) && p.name === node) return false;
  if (ts.isPropertySignature(p) && p.name === node) return false;
  if (ts.isMethodSignature(p) && p.name === node) return false;
  if (ts.isParameter(p) && p.name === node) return false;
  if (ts.isVariableDeclaration(p) && p.name === node) return isExportedValueVariableDecl(p);
  if (ts.isBindingElement(p)) {
    if (p.propertyName === node) return false;
    if (p.name === node) {
      let cur = p.parent;
      while (cur && (ts.isObjectBindingPattern(cur) || ts.isArrayBindingPattern(cur) || ts.isBindingElement(cur))) {
        cur = cur.parent;
      }
      return Boolean(cur && ts.isVariableDeclaration(cur) && isExportedValueVariableDecl(cur));
    }
  }
  if ((ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) && p.name === node) {
    return Boolean(
      (ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p))
      && hasModifier(p, ts.SyntaxKind.ExportKeyword)
      && !hasModifier(p, ts.SyntaxKind.DeclareKeyword),
    );
  }
  if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
  if (ts.isExportSpecifier(p)) {
    const exportDecl = p.parent?.parent;
    if (p.isTypeOnly || exportDecl?.isTypeOnly || exportDecl?.moduleSpecifier) return false;
    if (p.propertyName && p.name === node) return false;
    return true;
  }
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  if (ts.isTypeReferenceNode(p) || ts.isTypeQueryNode(p) || ts.isQualifiedName(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) return false;
  // Walk ancestors to skip pure type contexts (e.g., `typeof route`, type annotations),
  // while preserving runtime expressions inside class `extends` clauses and TS instantiation expressions.
  for (let prev = node, cur = p; cur; prev = cur, cur = cur.parent) {
    if (ts.isExpressionWithTypeArguments(cur)) {
      if (prev !== cur.expression) return false;
      const parent = cur.parent;
      if (parent && ts.isHeritageClause(parent)) {
        const owner = parent.parent;
        if (
          parent.token === ts.SyntaxKind.ExtendsKeyword
          && owner && (ts.isClassDeclaration(owner) || ts.isClassExpression(owner))
        ) {
          continue;
        }
        return false;
      }
      if (
        parent
        && (
          (typeof ts.isJSDocImplementsTag === 'function' && ts.isJSDocImplementsTag(parent))
          || (typeof ts.isJSDocAugmentsTag === 'function' && ts.isJSDocAugmentsTag(parent))
        )
      ) {
        return false;
      }
      continue;
    }
    if (ts.isTypeNode(cur)) return false;
  }
  return true;
}

function enclosingCallIfAllowedPosition(idNode) {
  // Climb transparent wrappers (parens, casts, object/array literals used directly as call arguments)
  // to check whether this binding reference is directly the callee or an argument of a CallExpression.
  let cur = idNode;
  let insideContainer = false;
  while (cur.parent) {
    const p = cur.parent;
    if (
      ts.isParenthesizedExpression(p)
      || ts.isAsExpression(p)
      || ts.isTypeAssertionExpression(p)
      || (ts.isExpressionWithTypeArguments(p) && p.expression === cur)
      || ts.isNonNullExpression(p)
      || (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(p))
    ) {
      cur = p;
      continue;
    }
    if (ts.isCallExpression(p) && (p.arguments.includes(cur) || (!insideContainer && p.expression === cur))) {
      return p;
    }
    if (ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p) || ts.isSpreadAssignment(p)) {
      insideContainer = true;
      cur = p.parent; // ObjectLiteralExpression
      continue;
    }
    if (ts.isObjectLiteralExpression(p) || ts.isArrayLiteralExpression(p)) {
      insideContainer = true;
      cur = p;
      continue;
    }
    return null;
  }
  return null;
}

function passesTargetIdentifier(arg, target) {
  const unwrapped = unwrapExpression(arg);
  if (ts.isIdentifier(unwrapped) && unwrapped.text === target) return true;
  if (ts.isObjectLiteralExpression(unwrapped)) {
    return unwrapped.properties.some(prop => {
      if (ts.isShorthandPropertyAssignment(prop)) return prop.name.text === target;
      if (ts.isPropertyAssignment(prop)) return passesTargetIdentifier(prop.initializer, target);
      if (ts.isSpreadAssignment(prop)) return passesTargetIdentifier(prop.expression, target);
      return false;
    });
  }
  if (ts.isArrayLiteralExpression(unwrapped)) {
    return unwrapped.elements.some(el => passesTargetIdentifier(el, target));
  }
  return false;
}

function extractRouteArg(callNode, target) {
  let matched = null;
  for (let i = 0; i < callNode.arguments.length; i += 1) {
    const arg = callNode.arguments[i];
    if (ts.isSpreadElement(arg)) return { unsupported: true };
    if (!passesTargetIdentifier(arg, target)) continue;
    if (matched) return { unsupported: true };
    const unwrapped = unwrapExpression(arg);
    if (ts.isIdentifier(unwrapped) && unwrapped.text === target) {
      matched = { index: i, propKey: null };
    } else if (ts.isObjectLiteralExpression(unwrapped)) {
      let propMatch = null;
      for (const prop of unwrapped.properties) {
        let key = null;
        let isTarget = false;
        if (ts.isShorthandPropertyAssignment(prop)) {
          key = prop.name.text;
          isTarget = prop.name.text === target;
        } else if (ts.isPropertyAssignment(prop)) {
          if (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name)) return { unsupported: true };
          key = prop.name.text;
          if (passesTargetIdentifier(prop.initializer, target)) {
            const propVal = unwrapExpression(prop.initializer);
            if (!ts.isIdentifier(propVal) || propVal.text !== target) return { unsupported: true };
            isTarget = true;
          }
        } else {
          // Reject SpreadAssignment, GetAccessor, SetAccessor, MethodDeclaration (can invoke getters / `this.route`).
          return { unsupported: true };
        }
        if (key === '__proto__') return { unsupported: true };
        if (isTarget) {
          if (propMatch !== null) return { unsupported: true };
          propMatch = key;
        } else if (propMatch !== null && key === propMatch) {
          return { unsupported: true };
        }
      }
      if (!propMatch) return { unsupported: true };
      matched = { index: i, propKey: propMatch };
    } else {
      return { unsupported: true };
    }
  }
  return matched ?? { unsupported: true };
}

function extractParamTarget(fnNode, routeArg) {
  if (!routeArg || routeArg.unsupported) return null;
  const params = fnNode.parameters ?? [];
  const hasThisParam = params.length > 0 && ts.isIdentifier(params[0].name) && params[0].name.text === 'this';
  const paramIndex = routeArg.index + (hasThisParam ? 1 : 0);
  if (routeArg.index < 0 || paramIndex >= params.length) return null;
  for (let i = hasThisParam ? 1 : 0; i <= paramIndex; i += 1) {
    if (params[i].dotDotDotToken) return null;
  }
  const param = params[paramIndex];
  if (routeArg.propKey == null) {
    if (!ts.isIdentifier(param.name) || param.name.text === 'this') return null;
    return { targetName: param.name.text, paramIndex };
  }
  if (!ts.isObjectBindingPattern(param.name)) return null;
  let matchedTarget = null;
  for (const el of param.name.elements) {
    if (!ts.isBindingElement(el) || el.dotDotDotToken) return null;
    let key = null;
    if (el.propertyName) {
      if (!ts.isIdentifier(el.propertyName) && !ts.isStringLiteral(el.propertyName)) return null;
      key = el.propertyName.text;
    } else {
      if (!ts.isIdentifier(el.name)) return null;
      key = el.name.text;
    }
    if (key === routeArg.propKey) {
      if (matchedTarget !== null || !ts.isIdentifier(el.name) || el.name.text === 'this') return null;
      matchedTarget = el.name.text;
    }
  }
  return matchedTarget ? { targetName: matchedTarget, paramIndex } : null;
}

function resolveRelativeSource(specifier, fromFile = 'server/main.ts') {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return specifier;
  const baseDir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/') + 1) : '';
  const parts = (baseDir + specifier).split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return specifier;
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function collectMainTopLevelBindings(file, fromFile = 'server/main.ts') {
  const resolvedImports = new Map();
  const constAliases = new Map();
  const unresolvable = new Set();

  // Pass 1: imports, top-level functions/classes, mutable let/var bindings, and block-nested module-hoisted var bindings.
  collectHoistedVarNames(file, unresolvable);
  for (const stmt of file.statements) {
    if (hasModifier(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
    if (ts.isImportDeclaration(stmt) && stmt.importClause && !stmt.importClause.isTypeOnly) {
      const spec = stringLiteralValue(stmt.moduleSpecifier);
      const source = spec ? resolveRelativeSource(spec, fromFile) : null;
      if (stmt.importClause.name) {
        unresolvable.add(stmt.importClause.name.text);
      }
      const nb = stmt.importClause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) {
        unresolvable.add(nb.name.text);
      } else if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          if (el.isTypeOnly) continue;
          const exportedName = el.propertyName ? el.propertyName.text : el.name.text;
          resolvedImports.set(el.name.text, { name: exportedName, source });
        }
      }
    } else if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) {
      if (stmt.name) unresolvable.add(stmt.name.text);
    } else if (ts.isVariableStatement(stmt) && !isConstDeclarationList(stmt.declarationList)) {
      for (const decl of stmt.declarationList.declarations) {
        collectBindingNames(decl.name, unresolvable);
      }
    }
  }

  // Pass 2: const bindings (simple identifier aliases vs non-identifier/destructured bindings).
  const rawConstAlias = new Map();
  for (const stmt of file.statements) {
    if (hasModifier(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
    if (ts.isVariableStatement(stmt) && isConstDeclarationList(stmt.declarationList)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const init = unwrapExpression(decl.initializer);
          if (ts.isIdentifier(init) && init.text !== 'route') {
            rawConstAlias.set(decl.name.text, init.text);
            continue;
          }
        }
        collectBindingNames(decl.name, unresolvable);
      }
    }
  }

  // Resolve const alias chains transitively (fixed point; cycle-safe).
  for (const [aliasName] of rawConstAlias) {
    const seen = new Set([aliasName]);
    let cur = rawConstAlias.get(aliasName);
    while (rawConstAlias.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = rawConstAlias.get(cur);
    }
    if (seen.has(cur) || unresolvable.has(cur)) {
      unresolvable.add(aliasName);
    } else if (resolvedImports.has(cur)) {
      resolvedImports.set(aliasName, resolvedImports.get(cur));
    } else {
      constAliases.set(aliasName, cur);
    }
  }

  return { resolvedImports, constAliases, unresolvable };
}

function collectAssignmentTargetIdentifiers(expr, out) {
  if (!expr) return;
  const unwrapped = unwrapExpression(expr);
  if (ts.isIdentifier(unwrapped)) {
    out.push(unwrapped);
  } else if (ts.isArrayLiteralExpression(unwrapped)) {
    for (const el of unwrapped.elements) collectAssignmentTargetIdentifiers(el, out);
  } else if (ts.isObjectLiteralExpression(unwrapped)) {
    for (const prop of unwrapped.properties) {
      if (ts.isShorthandPropertyAssignment(prop)) {
        out.push(prop.name);
      } else if (ts.isPropertyAssignment(prop)) {
        collectAssignmentTargetIdentifiers(prop.initializer, out);
      } else if (ts.isSpreadAssignment(prop)) {
        collectAssignmentTargetIdentifiers(prop.expression, out);
      }
    }
  } else if (ts.isSpreadElement(unwrapped)) {
    collectAssignmentTargetIdentifiers(unwrapped.expression, out);
  } else if (ts.isBinaryExpression(unwrapped) && unwrapped.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    collectAssignmentTargetIdentifiers(unwrapped.left, out);
  }
}

function collectMutatedTopLevelNames(file, out) {
  const targets = [];
  const evalCalls = [];
  const scan = node => {
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee) && callee.text === 'eval') {
        evalCalls.push(node);
      }
    }
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      collectAssignmentTargetIdentifiers(node.left, targets);
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      collectAssignmentTargetIdentifiers(node.operand, targets);
    } else if (
      (ts.isForInStatement(node) || ts.isForOfStatement(node))
      && !ts.isVariableDeclarationList(node.initializer)
    ) {
      collectAssignmentTargetIdentifiers(node.initializer, targets);
    }
    ts.forEachChild(node, scan);
  };
  ts.forEachChild(file, scan);
  for (const id of targets) {
    if (!isLocallyShadowed(id, id.text)) out.add(id.text);
  }
  return evalCalls;
}

function collectModuleFunctions(file) {
  const fnsByLocalName = new Map();
  const fnDeclNames = new Set();
  const exportedLocalNames = new Map(); // exportedName -> localName
  const constAliases = new Map();
  const rawConstAlias = new Map();
  const unresolvable = new Set();

  collectHoistedVarNames(file, unresolvable);
  const evalCalls = collectMutatedTopLevelNames(file, unresolvable);
  for (const stmt of file.statements) {
    if (hasModifier(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
    if (ts.isImportDeclaration(stmt) && stmt.importClause && !stmt.importClause.isTypeOnly) {
      if (stmt.importClause.name) unresolvable.add(stmt.importClause.name.text);
      const nb = stmt.importClause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) {
        unresolvable.add(nb.name.text);
      } else if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          if (!el.isTypeOnly) unresolvable.add(el.name.text);
        }
      }
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      fnDeclNames.add(stmt.name.text);
      if (fnsByLocalName.has(stmt.name.text)) {
        unresolvable.add(stmt.name.text);
      } else {
        fnsByLocalName.set(stmt.name.text, stmt);
      }
      if (hasModifier(stmt, ts.SyntaxKind.ExportKeyword) && !hasModifier(stmt, ts.SyntaxKind.DefaultKeyword)) {
        exportedLocalNames.set(stmt.name.text, stmt.name.text);
      }
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      unresolvable.add(stmt.name.text);
    } else if (ts.isVariableStatement(stmt)) {
      const isConst = isConstDeclarationList(stmt.declarationList);
      const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
      for (const decl of stmt.declarationList.declarations) {
        if (isConst && ts.isIdentifier(decl.name) && decl.initializer) {
          const init = unwrapExpression(decl.initializer);
          if ((ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && init.body) {
            if (fnsByLocalName.has(decl.name.text) || rawConstAlias.has(decl.name.text)) {
              unresolvable.add(decl.name.text);
            } else {
              fnsByLocalName.set(decl.name.text, init);
            }
            if (isExported) exportedLocalNames.set(decl.name.text, decl.name.text);
            continue;
          }
          if (ts.isIdentifier(init) && init.text !== 'route') {
            if (fnsByLocalName.has(decl.name.text) || rawConstAlias.has(decl.name.text)) {
              unresolvable.add(decl.name.text);
            } else {
              rawConstAlias.set(decl.name.text, init.text);
            }
            if (isExported) exportedLocalNames.set(decl.name.text, decl.name.text);
            continue;
          }
        }
        collectBindingNames(decl.name, unresolvable);
      }
    } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly && !stmt.moduleSpecifier && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) {
        if (el.isTypeOnly) continue;
        const localName = el.propertyName ? el.propertyName.text : el.name.text;
        exportedLocalNames.set(el.name.text, localName);
      }
    }
  }

  // Direct eval() anywhere in scope of a mutable top-level FunctionDeclaration can reassign it at runtime.
  for (const evalCall of evalCalls) {
    for (const fnName of fnDeclNames) {
      if (!isLocallyShadowed(evalCall, fnName)) unresolvable.add(fnName);
    }
  }

  for (const [aliasName] of rawConstAlias) {
    const seen = new Set([aliasName]);
    let cur = rawConstAlias.get(aliasName);
    while (rawConstAlias.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = rawConstAlias.get(cur);
    }
    if (seen.has(cur) || unresolvable.has(cur)) {
      unresolvable.add(aliasName);
    } else {
      constAliases.set(aliasName, cur);
    }
  }

  const resolveLocalFn = name => {
    if (unresolvable.has(name)) return null;
    const canonical = constAliases.get(name) ?? name;
    if (unresolvable.has(canonical)) return null;
    return fnsByLocalName.has(canonical) ? { name: canonical, fn: fnsByLocalName.get(canonical) } : null;
  };

  return { fnsByLocalName, exportedLocalNames, resolveLocalFn };
}

function collectTopLevelRouteFunctions(file) {
  const fns = new Set();
  const names = new Set();
  for (const stmt of file.statements) {
    if (hasModifier(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
    if (ts.isFunctionDeclaration(stmt) && stmt.body && stmt.parameters?.some(param => bindingContainsName(param.name, 'route'))) {
      fns.add(stmt);
      if (stmt.name) names.add(stmt.name.text);
    } else if (ts.isVariableStatement(stmt)) {
      const isConst = isConstDeclarationList(stmt.declarationList);
      for (const decl of stmt.declarationList.declarations) {
        if (!decl.initializer) continue;
        const init = unwrapExpression(decl.initializer);
        if ((ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && init.body
          && init.parameters?.some(param => bindingContainsName(param.name, 'route'))) {
          fns.add(init);
          if (isConst && ts.isIdentifier(decl.name)) names.add(decl.name.text);
        }
      }
    }
  }
  return { fns, names };
}

export function declarations(source, fileName = 'server/routes.ts', options = {}) {
  const { allowTopLevelRoute = true, registrar = null, routeArg = { index: 0, propKey: null } } = options;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = [];

  if (registrar) {
    const { exportedLocalNames, resolveLocalFn } = collectModuleFunctions(file);
    const localName = exportedLocalNames.get(registrar);
    const resolved = localName ? resolveLocalFn(localName) : null;
    if (!resolved || !resolved.fn.body) {
      assert.fail(`Registrar ${registrar} is not a statically analyzable exported function in ${fileName}`);
    }
    const initialParam = extractParamTarget(resolved.fn, routeArg);
    if (!initialParam) {
      assert.fail(`Unsupported route parameter shape for registrar ${registrar} in ${fileName}`);
    }

    const activeCallStack = new Set();

    const scanFunction = (fnNode, targetName, fnKey, routeParamIndex) => {
      if (activeCallStack.has(fnKey)) {
        assert.fail(`Unsupported recursive route registrar delegation in ${fileName}: ${fnKey}`);
      }
      activeCallStack.add(fnKey);
      const initialArgsLive = !ts.isArrowFunction(fnNode);

      const visit = (node, shadowed, argsLive) => {
        if (ts.isFunctionLike(node) && node !== fnNode) {
          if (node.name) visit(node.name, shadowed, argsLive);
          if (node.modifiers) {
            for (const mod of node.modifiers) visit(mod, shadowed, argsLive);
          }
          let paramShadowed = shadowed
            || (ts.isFunctionExpression(node) && node.name?.text === targetName);
          let paramArgsLive = ts.isArrowFunction(node) ? argsLive : false;
          for (const param of node.parameters ?? []) {
            visit(param, paramShadowed, paramArgsLive);
            if (bindingContainsName(param.name, targetName)) {
              paramShadowed = true;
            }
            if (bindingContainsName(param.name, 'arguments')) {
              paramArgsLive = false;
            }
          }
          const bodyShadowed = paramShadowed
            || Boolean(node.body && ts.isBlock(node.body) && hoistsVarName(node.body, targetName));
          const bodyArgsLive = paramArgsLive
            && !Boolean(node.body && ts.isBlock(node.body) && hoistsVarName(node.body, 'arguments'));
          if (node.body) visit(node.body, bodyShadowed, bodyArgsLive);
          return;
        }

        if (ts.isClassStaticBlockDeclaration(node)) {
          const staticShadowed = shadowed || hoistsVarName(node.body, targetName);
          visit(node.body, staticShadowed, false);
          return;
        }

        const nextShadowed = shadowed || (node !== fnNode && nodeShadowsName(node, targetName));
        const nextArgsLive = argsLive && !(node !== fnNode && nodeShadowsName(node, 'arguments'));
        if (nextArgsLive && isIdentifierValueRef(node, 'arguments')) {
          assert.fail(`Unsupported arguments object access in route registrar ${fileName}: ${node.parent.getText(file)}`);
        }
        if ((!nextShadowed || nextArgsLive) && ts.isCallExpression(node)) {
          const evalCallee = unwrapExpression(node.expression);
          if (ts.isIdentifier(evalCallee) && evalCallee.text === 'eval') {
            assert.fail(`Unsupported direct eval() in route scope ${fileName}: ${node.getText(file)}`);
          }
        }
        if (!nextShadowed) {
          if (isLiveVarReassignment(node, targetName)) {
            assert.fail(`Unsupported route binding reassignment in ${fileName}: ${node.getText(file)}`);
          }
          if (isIdentifierValueRef(node, targetName) && !enclosingCallIfAllowedPosition(node)) {
            assert.fail(`Unsupported route binding escape in ${fileName}: ${node.parent.getText(file)}`);
          }
          if (ts.isCallExpression(node)) {
            const callee = unwrapExpression(node.expression);
            if (ts.isIdentifier(callee) && callee.text === targetName) {
              if (node.arguments.some(arg => passesTargetIdentifier(arg, targetName))) {
                assert.fail(`Unsupported route binding escape in ${fileName}: ${node.getText(file)}`);
              }
              const method = node.arguments.length >= 1 ? stringLiteralValue(node.arguments[0]) : null;
              const path = node.arguments.length >= 2 ? stringLiteralValue(node.arguments[1]) : null;
              if (!method || !/^[A-Z]+$/.test(method) || !path || !path.startsWith('/')) {
                assert.fail(`Unsupported dynamic route() declaration in ${fileName}: ${node.getText(file)}`);
              }
              found.push(`${method} ${path}`);
            } else if (node.arguments.some(arg => passesTargetIdentifier(arg, targetName))) {
              const helperResolved = ts.isIdentifier(callee) && !isLocallyShadowed(node, callee.text)
                ? resolveLocalFn(callee.text)
                : null;
              const helperArg = helperResolved ? extractRouteArg(node, targetName) : null;
              const helperParam = helperResolved ? extractParamTarget(helperResolved.fn, helperArg) : null;
              if (!helperResolved || !helperResolved.fn.body || !helperParam) {
                assert.fail(`Unsupported route registrar delegation in ${fileName}: ${node.getText(file)}`);
              }
              scanFunction(helperResolved.fn, helperParam.targetName, `${helperResolved.name}@${helperParam.targetName}`, helperParam.paramIndex);
            }
          }
        }
        ts.forEachChild(node, child => visit(child, nextShadowed, nextArgsLive));
      };

      try {
        // Visit ALL parameter initializers with targetName unshadowed (earlier default closures share
        // the parameter environment and can capture targetName) plus `arguments` live, then fnNode.body.
        const params = fnNode.parameters ?? [];
        let afterShadowed = false;
        let paramArgsLive = initialArgsLive;
        for (let i = 0; i < params.length; i += 1) {
          const param = params[i];
          visit(param, afterShadowed, paramArgsLive);
          if (i > routeParamIndex && bindingContainsName(param.name, targetName)) afterShadowed = true;
          if (bindingContainsName(param.name, 'arguments')) paramArgsLive = false;
        }
        if (fnNode.body) visit(fnNode.body, afterShadowed, paramArgsLive);
      } finally {
        activeCallStack.delete(fnKey);
      }
    };

    scanFunction(resolved.fn, initialParam.targetName, `${resolved.name}@${initialParam.targetName}`, initialParam.paramIndex);
    return found;
  }

  // Unbound / top-level mode (e.g. server/main.ts or direct snippet checks).
  const hasTopLevelRoute = file.statements.some(stmt => statementBindsName(stmt, 'route'));
  const { resolveLocalFn } = collectModuleFunctions(file);
  const { fns: topLevelRouteFns, names: topLevelRouteNames } = collectTopLevelRouteFunctions(file);

  if (!allowTopLevelRoute && hasTopLevelRoute) {
    assert.fail(`Top-level route binding is not allowed in additive route module ${fileName}`);
  }
  if (hasTopLevelRoute && topLevelRouteFns.size > 0) {
    assert.fail(`Ambiguous top-level route binding alongside route registrar function in ${fileName}`);
  }

  const visit = (node, routeBound, routeShadowed, argsLive) => {
    const introducesRoute = !routeBound && !routeShadowed && topLevelRouteFns.has(node);
    const nextBound = routeBound || introducesRoute;

    if (ts.isFunctionLike(node)) {
      if (node.name) visit(node.name, routeBound, routeShadowed, argsLive);
      if (node.modifiers) {
        for (const mod of node.modifiers) visit(mod, routeBound, routeShadowed, argsLive);
      }
      let paramShadowed = routeShadowed
        || (nextBound && !introducesRoute && ts.isFunctionExpression(node) && node.name?.text === 'route');
      let paramArgsLive = introducesRoute
        ? !ts.isArrowFunction(node)
        : (ts.isArrowFunction(node) ? argsLive : false);
      for (const param of node.parameters ?? []) {
        visit(param, nextBound, paramShadowed, paramArgsLive);
        if (nextBound && !introducesRoute && bindingContainsName(param.name, 'route')) {
          paramShadowed = true;
        }
        if (bindingContainsName(param.name, 'arguments')) {
          paramArgsLive = false;
        }
      }
      const bodyShadowed = paramShadowed
        || (nextBound && !introducesRoute && Boolean(node.body && ts.isBlock(node.body) && hoistsVarName(node.body, 'route')));
      const bodyArgsLive = paramArgsLive
        && !Boolean(node.body && ts.isBlock(node.body) && hoistsVarName(node.body, 'arguments'));
      if (node.body) visit(node.body, nextBound, bodyShadowed, bodyArgsLive);
      return;
    }

    if (ts.isClassStaticBlockDeclaration(node)) {
      const staticShadowed = routeShadowed || (nextBound && hoistsVarName(node.body, 'route'));
      visit(node.body, nextBound, staticShadowed, false);
      return;
    }

    const shadowed = routeShadowed || (nextBound && nodeShadowsName(node, 'route'));
    const nextArgsLive = argsLive && !nodeShadowsName(node, 'arguments');

    if (nextArgsLive && isIdentifierValueRef(node, 'arguments')) {
      assert.fail(`Unsupported arguments object access in route registrar ${fileName}: ${node.parent.getText(file)}`);
    }

    if (((nextBound && !shadowed) || nextArgsLive) && ts.isCallExpression(node)) {
      const evalCallee = unwrapExpression(node.expression);
      if (ts.isIdentifier(evalCallee) && evalCallee.text === 'eval') {
        assert.fail(`Unsupported direct eval() in route scope ${fileName}: ${node.getText(file)}`);
      }
    }

    if (nextBound && !shadowed) {
      if (isLiveVarReassignment(node, 'route')) {
        assert.fail(`Unsupported route binding reassignment in ${fileName}: ${node.getText(file)}`);
      }
      if (isIdentifierValueRef(node, 'route') && !enclosingCallIfAllowedPosition(node)) {
        assert.fail(`Unsupported route binding escape in ${fileName}: ${node.parent.getText(file)}`);
      }
      if (ts.isCallExpression(node)) {
        const callee = unwrapExpression(node.expression);
        if (ts.isIdentifier(callee) && callee.text === 'route') {
          if (node.arguments.some(arg => passesTargetIdentifier(arg, 'route'))) {
            assert.fail(`Unsupported route binding escape in ${fileName}: ${node.getText(file)}`);
          }
          const method = node.arguments.length >= 1 ? stringLiteralValue(node.arguments[0]) : null;
          const path = node.arguments.length >= 2 ? stringLiteralValue(node.arguments[1]) : null;
          if (!method || !/^[A-Z]+$/.test(method) || !path || !path.startsWith('/')) {
            assert.fail(`Unsupported dynamic route() declaration in ${fileName}: ${node.getText(file)}`);
          }
          found.push(`${method} ${path}`);
        } else if (!hasTopLevelRoute && node.arguments.some(arg => passesTargetIdentifier(arg, 'route'))) {
          const resolved = ts.isIdentifier(callee) && !isLocallyShadowed(node, callee.text)
            ? resolveLocalFn(callee.text)
            : null;
          if (!resolved || !topLevelRouteNames.has(resolved.name)) {
            assert.fail(`Unsupported route registrar delegation in ${fileName}: ${node.getText(file)}`);
          }
        }
      }
    }
    ts.forEachChild(node, child => visit(child, nextBound, shadowed, nextArgsLive));
  };

  visit(file, hasTopLevelRoute, false, false);
  return found;
}

export function registeredModuleEntries(source, fromFile = 'server/main.ts') {
  const file = ts.createSourceFile(fromFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const { resolvedImports, constAliases, unresolvable } = collectMainTopLevelBindings(file, fromFile);
  const found = [];

  const visit = (node, routeShadowed) => {
    if (ts.isFunctionLike(node)) {
      if (node.name) visit(node.name, routeShadowed);
      if (node.modifiers) {
        for (const mod of node.modifiers) visit(mod, routeShadowed);
      }
      let paramShadowed = routeShadowed
        || (ts.isFunctionExpression(node) && node.name?.text === 'route');
      for (const param of node.parameters ?? []) {
        visit(param, paramShadowed);
        if (bindingContainsName(param.name, 'route')) {
          paramShadowed = true;
        }
      }
      const bodyShadowed = paramShadowed
        || Boolean(node.body && ts.isBlock(node.body) && hoistsVarName(node.body, 'route'));
      if (node.body) visit(node.body, bodyShadowed);
      return;
    }

    if (ts.isClassStaticBlockDeclaration(node)) {
      const staticShadowed = routeShadowed || hoistsVarName(node.body, 'route');
      visit(node.body, staticShadowed);
      return;
    }

    const shadowed = routeShadowed || nodeShadowsName(node, 'route');
    if (!shadowed) {
      if (isLiveVarReassignment(node, 'route')) {
        found.push({ registrar: `<escape:${node.getText(file)}>`, source: null, routeArg: { unsupported: true } });
      }
      if (isIdentifierValueRef(node, 'route') && !enclosingCallIfAllowedPosition(node)) {
        found.push({ registrar: `<escape:${node.parent.getText(file)}>`, source: null, routeArg: { unsupported: true } });
      }
      if (ts.isCallExpression(node)) {
        const callee = unwrapExpression(node.expression);
        if (ts.isIdentifier(callee) && callee.text === 'eval') {
          found.push({ registrar: `<escape:${node.getText(file)}>`, source: null, routeArg: { unsupported: true } });
        } else if (node.arguments.length >= 1 && node.arguments.some(arg => passesTargetIdentifier(arg, 'route'))) {
          const routeArg = extractRouteArg(node, 'route');
          if (ts.isIdentifier(callee) && callee.text === 'route') {
            found.push({ registrar: `<escape:${node.getText(file)}>`, source: null, routeArg: { unsupported: true } });
          } else if (routeArg.unsupported) {
            found.push({ registrar: `<unsupported-arg:${callee.getText(file)}>`, source: null, routeArg });
          } else if (ts.isIdentifier(callee) && !isLocallyShadowed(node, callee.text) && !unresolvable.has(callee.text)) {
            if (resolvedImports.has(callee.text)) {
              const imp = resolvedImports.get(callee.text);
              found.push({ registrar: imp.name, source: imp.source, routeArg });
            } else {
              found.push({ registrar: constAliases.get(callee.text) ?? callee.text, source: null, routeArg });
            }
          } else {
            // Member/computed/dynamic, locally-shadowed, or unresolvable top-level callees
            // cannot safely satisfy a listed registrar; emit a dynamic token to fail closed.
            found.push({ registrar: `<dynamic:${callee.getText(file)}>`, source: null, routeArg });
          }
        }
      }
    }
    ts.forEachChild(node, child => visit(child, shadowed));
  };

  visit(file, false);
  return found;
}

export function registeredModules(source) {
  return registeredModuleEntries(source).map(entry => entry.registrar);
}

export function checkRegistrarCoverage(mainSource, listedRegistrars) {
  const entries = registeredModuleEntries(mainSource);
  const withSources = listedRegistrars.length > 0 && typeof listedRegistrars[0] === 'object' && listedRegistrars[0] !== null;

  if (withSources) {
    const actualKeys = entries.map(e => `${e.registrar}@${e.source ?? '<unresolved>'}`);
    const listedKeys = listedRegistrars.map(m => `${m.registrar}@${m.source}`);
    assert.equal(new Set(actualKeys).size, actualKeys.length, 'Duplicate route registrar calls in server/main.ts');
    assert.equal(new Set(listedKeys).size, listedKeys.length, 'Duplicate registrars in additive-endpoints.json');
    assert.deepEqual([...actualKeys].sort(), [...listedKeys].sort(),
      'Additive route registrar drift: every registrar call passing route in server/main.ts must match additive-endpoints.json (registrar and import source)');
    return entries;
  }

  const actual = entries.map(e => e.registrar);
  assert.equal(new Set(actual).size, actual.length, 'Duplicate route registrar calls in server/main.ts');
  assert.equal(new Set(listedRegistrars).size, listedRegistrars.length, 'Duplicate registrars in additive-endpoints.json');
  assert.deepEqual([...actual].sort(), [...listedRegistrars].sort(),
    'Additive route registrar drift: every registrar call passing route in server/main.ts must match additive-endpoints.json');
  return actual;
}

// Installed fixtures stay frozen. Additive modules have their own explicit inventory/boundaries.
export async function checkRouteInventory(installed, call) {
  const main = readFileSync(new URL('server/main.ts', root), 'utf8');
  const mainDeclarations = declarations(main, 'server/main.ts');
  assert.deepEqual(mainDeclarations, installed.endpoints.map(e => `${e.method} ${e.path}`),
    'Installed routes changed; review compatibility without rerecording the baseline');
  const additions = JSON.parse(readFileSync(new URL('docs/implementation/contracts/additive-endpoints.json', root), 'utf8'));
  const actualEntries = checkRegistrarCoverage(main, additions.modules);
  const actualByKey = new Map(actualEntries.map(entry => [`${entry.registrar}@${entry.source}`, entry]));
  const all = [...mainDeclarations];
  for (const module of additions.modules) {
    const callEntry = actualByKey.get(`${module.registrar}@${module.source}`);
    assert.ok(callEntry, 'Additive route module is registered from its documented source');
    const actual = declarations(readFileSync(new URL(module.source, root), 'utf8'), module.source, {
      allowTopLevelRoute: false,
      registrar: module.registrar,
      routeArg: callEntry.routeArg,
    });
    assert.deepEqual(actual, module.endpoints.map(e => `${e.method} ${e.path}`), 'Additive route inventory drift');
    all.push(...actual);
    for (const endpoint of module.endpoints) {
      const path = endpoint.path.replace(/^\/api/, '').replace(/:\w+/g, '999999999')
        .replaceAll('([^/]+)', '00000000-0000-4000-8000-000000000001');
      await call(path, {
        method: endpoint.method, ...(['POST', 'PATCH'].includes(endpoint.method) ? { body: {} } : {}), expect: endpoint.anonymousStatus,
      });
    }
  }
  assert.equal(new Set(all).size, all.length, 'No duplicate registered API boundaries');
  return all.length - installed.endpoints.length;
}
