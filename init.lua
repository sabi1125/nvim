vim.cmd("language en_us")
require("config.lazy")

vim.opt.shiftwidth = 2
vim.opt.tabstop = 2
vim.opt.softtabstop = 2
vim.opt.belloff = "all"
vim.opt.smartindent = true
vim.opt.autoindent = true
vim.opt.number = true
vim.opt.relativenumber = true
vim.opt.backup = false
vim.opt.undodir = os.getenv("HOME") .. "/.vim/undodir"
vim.opt.undofile = true
vim.opt.incsearch = true
vim.opt.mouse = "a"
vim.opt.expandtab = true
vim.opt.hlsearch = true
vim.opt.clipboard = "unnamedplus"
vim.opt.swapfile = false
vim.opt.listchars = "tab:┃ ,eol:↴"
vim.opt.fillchars = "eob:·"
vim.g.qf_buflist_split_lines = 1
vim.opt.scrolloff = 10
vim.opt.ignorecase = true
