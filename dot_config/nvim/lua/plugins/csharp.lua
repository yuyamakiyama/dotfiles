return {
  {
    "neovim/nvim-lspconfig",
    opts = function(_, opts)
      local omnisharp = vim.tbl_get(opts, "servers", "omnisharp")
      if not omnisharp or not omnisharp.handlers then
        return
      end

      omnisharp.cmd = vim.list_extend(vim.deepcopy(omnisharp.cmd or vim.lsp.config.omnisharp.cmd), {
        "RoslynExtensionsOptions:EnableAnalyzersSupport=true",
        "RoslynExtensionsOptions:AnalyzeOpenDocumentsOnly=true",
        "FormattingOptions:EnableEditorConfigSupport=true",
      })

      omnisharp.handlers["textDocument/publishDiagnostics"] = function(err, diagnostics, ctx)
        if vim.fn.bufloaded(vim.uri_to_fname(diagnostics.uri)) == 1 then
          vim.lsp.diagnostic.on_publish_diagnostics(err, diagnostics, ctx)
        end
      end
    end,
  },
}
