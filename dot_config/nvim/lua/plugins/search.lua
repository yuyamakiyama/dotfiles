local ignore_case = { args = { "--ignore-case" } }

return {
  {
    "folke/snacks.nvim",
    opts = {
      picker = {
        matcher = { ignorecase = true, smartcase = false },
        sources = {
          grep = ignore_case,
          grep_word = ignore_case,
          grep_buffers = ignore_case,
        },
      },
    },
  },
}
