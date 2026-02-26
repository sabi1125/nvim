return {
  -- the colorscheme should be available when starting Neovim
  {
    "neanias/everforest-nvim",
    lazy = false,
    priority = 1000,
    config = function()
      -- Initialize everforest with a fix for the "note" highlight
      require('everforest').setup({
        background = "medium",         -- or "hard" / "soft"
        on_highlights = function(hl, palette)
          -- Fix the 'note' keyword being invisible in SQL/Comments
          -- We link it to 'Todo' but ensure 'Todo' is actually visible
          hl.Todo = { fg = palette.orange, bold = true }

          -- Specific Tree-sitter groups that often cause the "invisible" word in SQL
          hl["@comment.note"] = { fg = palette.orange, bold = true }
          hl["@text.todo.note"] = { fg = palette.orange, bold = true }
        end,
      })

      -- Load the colorscheme AFTER the setup
      vim.cmd([[colorscheme everforest]])
    end,
  },

  -- I have a separate config.mappings file where I require which-key.
  -- With lazy the plugin will be automatically loaded when it is required somewhere
  { "folke/which-key.nvim", lazy = true },

  {
    "nvim-neorg/neorg",
    -- lazy-load on filetype
    ft = "norg",
    -- options for neorg. This will automatically call `require("neorg").setup(opts)`
    opts = {
      load = {
        ["core.defaults"] = {},
      },
    },
  },

  {
    "dstein64/vim-startuptime",
    -- lazy-load on a command
    cmd = "StartupTime",
    -- init is called during startup. Configuration for vim plugins typically should be set in an init function
    init = function()
      vim.g.startuptime_tries = 10
    end,
  },

  -- if some code requires a module from an unloaded plugin, it will be automatically loaded.
  -- So for api plugins like devicons, we can always set lazy=true
  {
    "nvim-tree/nvim-web-devicons",
    lazy = true,
  },

  -- you can use the VeryLazy event for things that can
  -- load later and are not important for the initial UI
  {
    "stevearc/dressing.nvim",
    event = "VeryLazy",
  },

  {
    "Wansmer/treesj",
    keys = { {
      "J",
      "<cmd>TSJToggle<cr>",
      desc = "Join Toggle",
    } },
    opts = {
      use_default_keymaps = false,
      max_join_length = 150,
    },
  },

  {
    "monaqa/dial.nvim",
    -- lazy-load on keys
    -- mode is `n` by default. For more advanced options, check the section on key mappings
    keys = { "<C-a>", { "<C-x>", mode = "n" } },
  },

  {
    "nvimdev/dashboard-nvim",
    event = "VimEnter",
    config = function()
      require("dashboard").setup({
        -- config
      })
    end,
    dependencies = { { "nvim-tree/nvim-web-devicons" } },
  },

  {
    "Fildo7525/pretty_hover",
    event = "LspAttach", -- only load after LSP attaches
    opts = {
      border = "rounded",
      max_width = 80,
      max_height = 20,
      toggle = false,
      wrap = true,
    },
    config = function(_, opts)
      require("pretty_hover").setup(opts)
    end,
  },
}
