// O binário é só um ponto de entrada: toda a lógica vive em `lib.rs`
// (comandos Tauri finos que delegam no `radio-core`) e na UI React.
// Não colocar lógica de rádio aqui.
fn main() {
    make_it_lib::run();
}
