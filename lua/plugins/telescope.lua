return {
  {
    'nvim-telescope/telescope.nvim',
    tag = '0.1.8',
    dependencies = {
      'nvim-lua/plenary.nvim',
      'nvim-tree/nvim-web-devicons',
    },
    config = function()
      local builtin = require('telescope.builtin')

      -- File search and grep
      vim.keymap.set("n", "<C-f>", builtin.find_files, { noremap = true, silent = true })
      vim.keymap.set("n", "<C-s>", builtin.live_grep, { noremap = true, silent = true })
      vim.keymap.set("n", "<C-d>", builtin.resume, { noremap = true, silent = true })

      -- LSP-related pickers
      vim.keymap.set("n", "R", builtin.lsp_references, { noremap = true, silent = true })
      vim.keymap.set("n", "D", builtin.lsp_definitions, { noremap = true, silent = true })
      vim.keymap.set("n", "I", builtin.lsp_implementations, { noremap = true, silent = true })

      -- Hover is better handled with vim.lsp.buf.hover() directly:
      vim.keymap.set("n", "K", vim.lsp.buf.hover, { noremap = true, silent = true })
    end
  }
}
