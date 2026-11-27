'use strict';
const os = require('node:os');
const path = require('node:path');

// The dashboard and the agents must open the same file. An installed plugin may run from a
// copy of this folder, so the data lives in the user's home folder, not next to the code.
const dbPath = () => process.env.COMPANY_DB || path.join(os.homedir(), '.companyos', 'company.db');

// The folder a person can open: readable memory files and the work the agents deliver.
const workspaceDir = () => process.env.COMPANY_HOME
  || (process.env.COMPANY_DB ? path.join(path.dirname(path.resolve(process.env.COMPANY_DB)), 'workspace') : path.join(os.homedir(), 'CompanyOS'));

const taskDir = (id) => path.join(workspaceDir(), 'work', `task-${Number(id)}`);

module.exports = { dbPath, workspaceDir, taskDir };
