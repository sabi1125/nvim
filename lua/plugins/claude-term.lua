-- Claude Code terminal toggle
local claude_term = {}
local claude_bufnr = nil
local claude_win_id = nil

local function get_claude_window()
  -- Find existing Claude Code window
  for _, win in ipairs(vim.api.nvim_list_wins()) do
    local buf = vim.api.nvim_win_get_buf(win)
    local name = vim.api.nvim_buf_get_name(buf)
    if name:match("claude.*term") or vim.bo[buf].buftype == "terminal" then
      -- Check if it's our Claude terminal buffer
      if buf == claude_bufnr then
        return win, buf
      end
    end
  end
  return nil, nil
end

function claude_term.toggle()
  local win, buf = get_claude_window()

  if win then
    -- Claude Code is visible, hide it
    vim.api.nvim_win_hide(win)
  else
    -- Create or show Claude Code terminal
    if claude_bufnr and vim.api.nvim_buf_is_valid(claude_bufnr) then
      -- Reuse existing buffer, split below
      vim.cmd("belowright 50split")
      vim.api.nvim_win_set_buf(vim.api.nvim_get_current_win(), claude_bufnr)
      claude_win_id = vim.api.nvim_get_current_win()
    else
      -- Create new terminal buffer, split below
      vim.cmd("belowright 30split | terminal")
      claude_bufnr = vim.api.nvim_win_get_buf(vim.api.nvim_get_current_win())
      claude_win_id = vim.api.nvim_get_current_win()

      -- Start Claude Code in the terminal
      vim.cmd("startinsert")
      vim.defer_fn(function()
        -- Get the job ID and send text
        local job_id = vim.b[claude_bufnr].terminal_job_id
        if job_id then
          vim.fn.chansend(job_id, "claude\n")
        end
      end, 500)
    end

    -- Set window height (larger for Claude Code)
    vim.api.nvim_win_set_height(vim.api.nvim_get_current_win(), 25)
    -- Enter insert mode automatically
    vim.cmd("startinsert")
  end
end

-- Keybinding to toggle Claude Code
vim.keymap.set("n", "<leader>cc", function()
  claude_term.toggle()
end, { noremap = true, silent = true, desc = "Toggle Claude Code" })

-- Also support <leader>c for quick access
vim.keymap.set("n", "<leader>c", function()
  claude_term.toggle()
end, { noremap = true, silent = true, desc = "Toggle Claude Code" })

-- Make Esc pass through to terminal
vim.keymap.set("t", "<Esc>", "<Esc>", { noremap = true })

return {}
