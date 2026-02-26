-- Native terminal toggle (replaced vim-floaterm)
local terminal = {}
local terminal_bufnr = nil
local terminal_win_id = nil

local function get_terminal_window()
  -- Find existing terminal window
  for _, win in ipairs(vim.api.nvim_list_wins()) do
    local buf = vim.api.nvim_win_get_buf(win)
    if vim.bo[buf].buftype == "terminal" then
      return win, buf
    end
  end
  return nil, nil
end

function terminal.toggle()
  local win, buf = get_terminal_window()

  if win then
    -- Terminal is visible, hide it
    vim.api.nvim_win_hide(win)
  else
    -- Create or show terminal
    if terminal_bufnr and vim.api.nvim_buf_is_valid(terminal_bufnr) then
      -- Reuse existing buffer, split below
      vim.cmd("belowright 50split")
      vim.api.nvim_win_set_buf(vim.api.nvim_get_current_win(), terminal_bufnr)
    else
      -- Create new terminal buffer, split below
      vim.cmd("belowright 50split | terminal")
      terminal_bufnr = vim.api.nvim_win_get_buf(vim.api.nvim_get_current_win())
    end

    -- Set window height to 10 lines (VSCode-like)
    vim.api.nvim_win_set_height(vim.api.nvim_get_current_win(), 17)
    -- Enter insert mode automatically
    vim.cmd("startinsert")
  end
end

vim.keymap.set("n", "<leader>m", function()
  terminal.toggle()
end, { noremap = true, silent = true, desc = "Toggle terminal" })

-- Make Esc pass through to terminal (not switch to normal mode)
-- Using vim.keymap.set with mode 't' for terminal-mode mapping
vim.keymap.set("t", "<Esc>", "<Esc>", { noremap = true })

return {}
