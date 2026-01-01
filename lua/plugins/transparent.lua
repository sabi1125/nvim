return {
  {
    'tribela/transparent.nvim',
    name = 'transparent',
    after = { 'noice' },
    config = function()
      require('transparent').setup({
        extra_groups = {
          'NormalNC',
          'NormalFloat',
          'StatusLine',
          'StatusLineNC',
          'TabLine',
          'TabLineFill',
          'SnacksLayoutBox',
          'SnacksPickerNormal',
          'SnacksPickerPrompt',
          'TelescopeNormal',
          'TelescopeBorder',
          'TelescopePromptNormal',
          'NoiceCmdlinePopup',
          'NoiceFloat',
          'NoicePopup',
          'NoiceBorder',
          'FloatBorder',
          'FloatTitle',
        },
        excludes = {
          'CursorLine',
          'CursorColumn',
        },
      })
    end,
  },
}
