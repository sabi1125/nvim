return {
  "windwp/nvim-autopairs",
  event = "InsertEnter",
  opts = {},

  config = function(_, opts)
    -- Just basic setup, no Snacks integration for now
    require("nvim-autopairs").setup(opts)
  end,
}
