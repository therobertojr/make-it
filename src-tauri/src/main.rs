// O binário é só um ponto de entrada: toda a lógica vive em `lib.rs`
// (comandos Tauri finos que delegam no `radio-core`) e na UI React.
// Não colocar lógica de rádio aqui.
//
// Em release no Windows, o binário não tem consola (como o Play It!
// e o Record It!): sem isto, o Make It! abria uma janela de CMD
// atrás da aplicação — e fechá-la fechava o programa (item 8 do
// feedback v0.1.0).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    make_it_lib::run();
}
